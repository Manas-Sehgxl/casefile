import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { readTirionResult, runTirion, TirionError } from "../src/tirion.ts";
import type { TirionOptions } from "../src/tirion.ts";
import { fakeTirion } from "./fake-tirion.ts";

test("passes the prompt through stdin and reads the result-json aggregate", async (t) => {
  const { cwd } = await fakeTirion(t);
  const prompt = "@not-a-file\n$HOME '你好'";
  const result = await runTirion(prompt, { cwd, mode: "ask", timeoutMs: 5_000 });
  assert.equal(result.finalText, prompt);
  assert.equal(result.sessionId, "sess_fake");
  assert.ok(result.durationMs >= 0);
  assert.deepEqual(result.usage, { inputTokens: 12, outputTokens: 8, reasoningTokens: 2 });
});

test("leaves unreported token usage absent", async (t) => {
  const { cwd } = await fakeTirion(t);
  const result = await runTirion("no usage", { cwd, mode: "ask", timeoutMs: 5_000 });
  assert.equal(result.usage, undefined);
});

test("passes the schema unchanged as JSON and honors cwd and mode", async (t) => {
  const { cwd } = await fakeTirion(t);
  const outputSchema = { type: "object", properties: { label: { const: 'a "quoted" value' } } };
  const result = await runTirion("inspect schema", { cwd, mode: "build", timeoutMs: 5_000, outputSchema });
  assert.deepEqual(JSON.parse(result.finalText), { schema: outputSchema, mode: "build", cwd: await realpath(cwd) });
});

test("passes allowlisted environment variables, not secrets", async (t) => {
  const { cwd } = await fakeTirion(t);
  const keys = { CASEFILE_TEST_SECRET: "not-for-tirion", XDG_CASEFILE_TEST: "allowed" };
  const original = Object.entries(keys).map(([key]) => [key, process.env[key]] as const);
  t.after(() => {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, keys);
  const result = await runTirion("environment", { cwd, mode: "ask", timeoutMs: 5_000 });
  const env: unknown = JSON.parse(result.finalText);
  assert.ok(env && typeof env === "object");
  assert.ok("PATH" in env);
  assert.ok("XDG_CASEFILE_TEST" in env && env.XDG_CASEFILE_TEST === "allowed");
  assert.ok(!("CASEFILE_TEST_SECRET" in env));
});

const failures = [
  ["disconnect", "connection_lost", 75, true, /reconnect attempts exhausted/],
  ["plan limit", "plan_limit_reached", 1, false, /quota exhausted/],
  ["generic error", "failure", 1, false, /configuration broke/],
  ["cyber policy", "refused", 75, false, /^The model provider refused the request\.$/],
  ["flagged stderr", "refused", 1, false, /^The model provider refused the request\.$/],
  ["malformed", "failure", 0, false, /unexpected result-json/],
] as const;

for (const [prompt, kind, exitCode, retryable, message] of failures) {
  test(`classifies ${prompt}`, async (t) => {
    const { cwd } = await fakeTirion(t);
    await assert.rejects(runTirion(prompt, { cwd, mode: "ask", timeoutMs: 5_000 }), (error: unknown) => {
      assert.ok(error instanceof TirionError);
      assert.equal(error.kind, kind);
      assert.equal(error.exitCode, exitCode);
      assert.equal(error.retryable, retryable);
      assert.match(error.message, message);
      return true;
    });
  });
}

test("only build mode accepts the recorded finished turn, including recovery from disk", () => {
  const envelope = { exit_code: 1, exit_classification: "incomplete", outcome: { status: "incomplete", reason: "recovery_exhausted" },
    stop_reason: "end_turn", final_text: "...", session_id: "sess_x" };
  const stdout = JSON.stringify(envelope);
  const expected = { finalText: "...", sessionId: "sess_x", durationMs: 0 };
  assert.deepEqual(readTirionResult(stdout, "", 1, null, 0, "build"), expected);
  assert.deepEqual(readTirionResult(stdout, "", undefined, null, 0, "build"), expected);
  assert.throws(() => readTirionResult(stdout, "", 1, null, 0, "ask"), { kind: "failure" });
  assert.throws(() => readTirionResult(stdout, "", 2, null, 0, "build"), { kind: "failure" });
  assert.throws(() => readTirionResult(stdout, "", 1, "SIGKILL", 0, "build"), { kind: "failure" });
  assert.throws(() => readTirionResult(stdout, "REQUEST_FLAGGED", 1, null, 0, "build"), { kind: "refused" });
  assert.throws(() => readTirionResult(stdout, "plan limit reached", 1, null, 0, "build"), { kind: "plan_limit_reached" });
  for (const change of [
    { exit_classification: "failure" }, { outcome: { status: "incomplete", reason: "other" } },
    { stop_reason: "cancelled" }, { final_text: null }, { error: "worker failed" },
  ]) assert.throws(() => readTirionResult(JSON.stringify({ ...envelope, ...change }), "", 1, null, 0, "build"), { kind: "failure" });
});

function stopped(pid: number): boolean {
  try {
    return execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).trim().startsWith("Z");
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 1) return true;
    throw error;
  }
}

async function assertGroupStopped(cwd: string): Promise<void> {
  const pids: number[] = JSON.parse(await readFile(join(cwd, "pids"), "utf8"));
  assert.equal(pids.length, 2);
  for (let attempt = 0; attempt < 20; attempt++) {
    if (pids.every(stopped)) return;
    await delay(25);
  }
  assert.fail(`Tirion child or grandchild still running: ${pids.join(", ")}`);
}

test("timeout kills both Tirion and its grandchild", { timeout: 8_000 }, async (t) => {
  const { cwd } = await fakeTirion(t);
  await assert.rejects(runTirion("wait forever", { cwd, mode: "ask", timeoutMs: 1_500 }), {
    name: "TirionError", kind: "timed_out",
  });
  await assertGroupStopped(cwd);
});

test("aborting an active run stops Tirion and its grandchild", { timeout: 8_000 }, async (t) => {
  const { cwd } = await fakeTirion(t);
  const controller = new AbortController();
  const run = runTirion("wait forever", { cwd, mode: "ask", timeoutMs: 5_000, signal: controller.signal });
  const rejected = assert.rejects(run, { name: "TirionError", kind: "cancelled" });
  for (let attempt = 0; attempt < 80; attempt++) {
    if (await readFile(join(cwd, "pids"), "utf8").catch(() => "")) break;
    await delay(25);
  }
  controller.abort();
  await rejected;
  await assertGroupStopped(cwd);
});

test("an already-aborted signal prevents launch", async () => {
  const options: TirionOptions = { cwd: "/casefile-missing", mode: "ask", timeoutMs: 5_000, signal: AbortSignal.abort() };
  await assert.rejects(runTirion("do not launch", options), { name: "TirionError", kind: "cancelled" });
});
