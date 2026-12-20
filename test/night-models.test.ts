import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CaseState } from "../src/case-state.ts";
import type { NightConfig } from "../src/night-config.ts";
import { fixture } from "./crew-fakes.ts";

const worker = fileURLToPath(new URL("./night-worker.ts", import.meta.url));
const google = { provider: "google", model: "gemini-4-neon" };
const openai = { provider: "openai", model: "gpt-6.1" };

async function run(cwd: string, signal: AbortSignal, stop?: string) {
  const child = spawn(process.execPath, [worker, ...(stop ? [stop] : [])], {
    cwd, stdio: ["ignore", "pipe", "pipe"], signal, killSignal: "SIGKILL",
  });
  let text = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => { text += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { text += chunk; });
  return new Promise<{ code: number | null; signal: NodeJS.Signals | null; text: string }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal, text }));
  });
}

async function choose(path: string, choice: Pick<NightConfig, "model" | "caseModels">): Promise<void> {
  await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, "utf8")), ...choice }));
}

async function calls(root: string): Promise<[string, string | null, string | null][]> {
  return (await readFile(join(root, "model-calls"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
}

async function runFile(root: string, file: string): Promise<string> {
  const [night] = await readdir(join(root, "runs"));
  return readFile(join(root, "runs", night!, file), "utf8");
}

function used(roles: string[], model?: NightConfig["model"]) {
  return roles.map((role) => [role, model?.provider ?? null, model?.model ?? null]);
}

const allRoles = ["read", "reproduce", "challenge", "fix", "reporter"];

describe("model selection", { concurrency: 2 }, () => {
  test("omitting model settings keeps Tirion's defaults and skips model preflight", async (t) => {
    const f = await fixture(t, "decline", false);
    const result = await run(f.root, t.signal);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(await calls(f.root), used(["read", "reporter"]));
    assert.equal((JSON.parse(await readFile(f.state, "utf8")) as CaseState).model, undefined);
    await assert.rejects(readFile(join(f.root, "model-checks")), { code: "ENOENT" });
  });

  test("the night model reaches all five roles and remains pinned across SIGKILL and a config edit", async (t) => {
    const f = await fixture(t, "happy", false);
    await choose(f.config, { model: google });
    const stopped = await run(f.root, t.signal, "challenge:same_bug");
    assert.equal(stopped.signal, "SIGKILL", stopped.text);
    assert.deepEqual((JSON.parse(await readFile(f.state, "utf8")) as CaseState).model, google);
    await choose(f.config, { model: openai, caseModels: { "sample-1000": openai } });
    const result = await run(f.root, t.signal);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(await calls(f.root), used(allRoles, google));
    assert.equal(await readFile(join(f.root, "model-checks"), "utf8"), "google/gemini-4-neon\n");
  });

  test("an override only changes its own case and mixed reports group tokens by model", async (t) => {
    const f = await fixture(t, "decline", false);
    await writeFile(join(f.root, "reports", "1001.json"), JSON.stringify({ number: 1001, title: "Later report", body: "No detail", createdAt: "2026-01-02T00:00:00Z" }));
    await choose(f.config, { model: openai, caseModels: { "sample-1000": google, "sample-1002": google } });
    const result = await run(f.root, t.signal);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(await calls(f.root), [...used(["read"], google), ...used(["read"], openai),
      ...used(["reporter"], google), ...used(["reporter"], openai)]);
    assert.match(await runFile(f.root, "night.log"), /sample-1002 is not in the backlog/);
    const html = await runFile(f.root, "report.html");
    assert.match(html, /sample-1000[\s\S]*?Model: google\/gemini-4-neon[\s\S]*?sample-1001[\s\S]*?Model: openai\/gpt-6\.1/);
    for (const text of [html, await runFile(f.root, "report.md")]) {
      const plain = text.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)));
      assert.match(plain, /Model: google\/gemini-4-neon/);
      assert.match(plain, /Model: openai\/gpt-6\.1/);
      assert.match(plain, /google\/gemini-4-neon tokens: 6 input, 4 output/);
      assert.match(plain, /openai\/gpt-6\.1 tokens: 6 input, 4 output/);
    }
  });

  test("a refusal is final and names the selected provider", async (t) => {
    const f = await fixture(t, "refused-read", false);
    await choose(f.config, { model: openai, caseModels: { "sample-1000": google } });
    const result = await run(f.root, t.signal);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(await calls(f.root), [...used(["read"], google), ...used(["read", "reporter"], openai)]);
    assert.equal((JSON.parse(await readFile(f.state, "utf8")) as CaseState).errorKind, "refused");
    for (const file of ["night.log", "report.html", "report.md"]) {
      const text = await runFile(f.root, file);
      assert.match(text, /provider google refused the request/);
      assert.doesNotMatch(text, /cyber_policy|private\/token/);
    }
  });

  test("missing sign-in stops before the night or any case starts", async (t) => {
    const f = await fixture(t, "missing-model-sign-in", false);
    await choose(f.config, { caseModels: { "sample-1000": google } });
    const result = await run(f.root, t.signal);
    assert.notEqual(result.code, 0);
    assert.equal(result.text.trim().split("\n").length, 1, result.text);
    assert.match(result.text, /tirion auth set google/);
    for (const file of ["runs", ".casefile/night.json", "model-calls"]) {
      await assert.rejects(readFile(join(f.root, file)), { code: "ENOENT" });
    }
  });
});
