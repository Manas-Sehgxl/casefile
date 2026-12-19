import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CaseState } from "../src/case-state.ts";
import { fixture } from "./crew-fakes.ts";

const worker = fileURLToPath(new URL("./night-worker.ts", import.meta.url));

async function run(config: string, stop?: string) {
  const child = spawn(process.execPath, [worker, config, ...(stop ? [stop] : [])], { stdio: ["ignore", "pipe", "pipe"] });
  let diagnostics = "";
  child.stdout.on("data", (data: Buffer) => { diagnostics += data.toString(); });
  child.stderr.on("data", (data: Buffer) => { diagnostics += data.toString(); });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      try {
        if (stop) assert.equal(signal, "SIGKILL", diagnostics);
        else assert.equal(code, 0, diagnostics);
        resolve();
      } catch (error) { reject(error); }
    });
  });
  return diagnostics;
}

const scenarios = [
  ["happy", true, "fixed"], ["decline", true, "cannot_tell"], ["no-repro", false, "not_reproduced"],
  ["disputed", false, "reproduction_disputed"], ["tamper", false, "fix_failed"], ["gate-retry", true, "fixed"],
  ["gate-unavailable", true, "gate_unavailable"], ["limit", false, "fixed"], ["dry", false, "fixed"],
] as const;

describe("night outcomes", { concurrency: 3 }, () => {
for (const [mode, publish, outcome] of scenarios) {
  test(`night: ${mode}`, { timeout: 35_000 }, async (t) => {
    const f = await fixture(t, mode, publish);
    const diagnostics = await run(f.config);
    const state = JSON.parse(await readFile(f.state, "utf8")) as CaseState;
    assert.equal(state.outcome, outcome, `${diagnostics}\n${JSON.stringify(state)}`);
    const calls = (await readFile(join(f.root, "calls"), "utf8")).trim().split("\n");
    if (!publish) assert.ok(!calls.some((call) => ["push", "draft", "ready"].includes(call)));
    if (mode === "decline") assert.deepEqual(calls, ["read"]);
    if (mode === "no-repro") assert.equal(calls.filter((call) => call === "reproduce").length, 3);
    if (mode === "disputed") assert.equal(calls.filter((call) => call === "challenge").length, 2);
    if (mode === "tamper") assert.equal(calls.filter((call) => call === "fix").length, 3);
    if (mode === "happy" || mode === "gate-retry") {
      assert.equal(state.history?.kind, "culprit");
      assert.equal(state.history.sha, f.culprit);
      assert.equal(calls.filter((call) => call === "push").length, mode === "happy" ? 1 : 2);
      assert.equal(calls.filter((call) => call === "draft").length, 1);
      assert.equal(calls.filter((call) => call === "ready").length, 1);
    }
    if (mode === "limit") assert.equal(await readFile(join(f.root, "waits"), "utf8"), "840000\n");
  });
}
});

test("night resumes across SIGKILL at every case stage", { timeout: 35_000 }, async (t) => {
  const f = await fixture(t, "happy", true);
  for (const stop of ["read:Started", "reproduce:Attempt 1", "challenge:same_bug", "history:Step 3", "fix:Attempt 1", "verify:Attempt 1", "gate:Attempt 1", "finish:Started"]) {
    await run(f.config, stop);
  }
  await run(f.config);
  const state = JSON.parse(await readFile(f.state, "utf8")) as CaseState;
  assert.equal(state.outcome, "fixed", JSON.stringify(state));
  const calls = (await readFile(join(f.root, "calls"), "utf8")).trim().split("\n");
  for (const name of ["read", "reproduce", "challenge", "fix", "vet", "push", "draft", "ready", "suite:bad", "suite:good"]) {
    assert.equal(calls.filter((call) => call === name).length, 1, name);
  }
  assert.equal(calls.filter((call) => call === "repro:bad").length, 3);
  assert.equal(calls.filter((call) => call === "repro:good").length, 1);
  assert.equal(calls.filter((call) => call === "verify:good").length, 3);
  const nights = await readdir(join(f.root, "runs"));
  assert.equal(nights.length, 1);
  const log = await readFile(join(f.root, "runs", nights[0]!, "night.log"), "utf8");
  assert.match(log, /Process stopped at/);
  assert.match(log, /Picked up sample-1000 again at history/);
});
