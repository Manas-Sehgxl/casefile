import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CaseState } from "../src/case-state.ts";
import { fixture } from "./crew-fakes.ts";
import { readReportData } from "../src/report-data.ts";
import type { NightState } from "../src/night-state.ts";

const worker = fileURLToPath(new URL("./night-worker.ts", import.meta.url));
let compileCache: string;
before(async () => { compileCache = await mkdtemp(join(tmpdir(), "casefile-test-cache-")); });
after(() => rm(compileCache, { recursive: true, force: true }));

async function run(cwd: string, signal: AbortSignal, stop?: string) {
  const child = spawn(process.execPath, [worker, ...(stop ? [stop] : [])], {
    cwd, stdio: ["ignore", "pipe", "pipe"], signal, killSignal: "SIGKILL", env: { ...process.env, NODE_COMPILE_CACHE: compileCache },
  });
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
  ["no-repro", false, "not_reproduced"], ["no-file", false, "error"],
  ["disputed", false, "reproduction_disputed"], ["tamper", false, "error"], ["gate-retry", true, "fixed"],
  ["gate-unavailable", true, "gate_unavailable"], ["limit", false, "fix_unchecked"],
] as const;

describe("night", { concurrency: true }, () => {
describe("night outcomes", { concurrency: 4 }, () => {
for (const [mode, publish, outcome] of scenarios) {
  test(`night: ${mode}`, { timeout: 35_000 }, async (t) => {
    const f = await fixture(t, mode, publish);
    const diagnostics = await run(f.root, t.signal);
    const state = JSON.parse(await readFile(f.state, "utf8")) as CaseState;
    assert.equal(state.outcome, outcome, `${diagnostics}\n${JSON.stringify(state)}`);
    const calls = (await readFile(join(f.root, "calls"), "utf8")).trim().split("\n");
    if (!publish) assert.ok(!calls.some((call) => ["push", "draft", "ready"].includes(call)));
    if (mode === "no-repro") assert.equal(calls.filter((call) => call === "reproduce").length, 3);
    if (mode === "disputed") assert.equal(calls.filter((call) => call === "challenge").length, 2);
    if (mode === "no-file" || mode === "tamper") {
      const step = mode === "no-file" ? "reproduce" : "fix";
      const reason = mode === "no-file" ? "Reproducer did not create a valid test file." : "Fix changed protected files.";
      assert.equal(calls.filter((call) => call === step).length, 3);
      assert.equal(state.reason, reason);
      assert.ok((await nightLog(f.root)).includes(`Attempt 3: ${reason}`));
      if (mode === "no-file") assert.ok(!calls.some((call) => call.startsWith("repro:")));
    }
    if (outcome === "fix_unchecked") {
      assert.equal(state.verified, true);
      assert.equal(state.gatePassed, undefined);
    }
    if (mode === "gate-retry") {
      const [night] = await readdir(join(f.root, "runs"));
      const report = await readFile(join(f.root, "runs", night!, "report.html"), "utf8");
      assert.match(report, /The case of the wrong answer/);
      assert.match(report, /among 3 commits/);
      assert.match(report, /class="cell candidate"/);
      assert.match(report, /Still a suspect/);
      assert.match(report, /https:\/\/github.com\/crew\/fixture\/pull\/2/);
      assert.match(report, /SonarQube found duplicated lines 5\.9% \(limit 3%\), library_test\.go 730-760\. Tirion fixed it/);
      const markdown = await readFile(join(f.root, "runs", night!, "report.md"), "utf8");
      assert.match(markdown, /SonarQube found duplicated lines.*Tirion fixed it/);
      assert.match(state.attempts[0] ?? "", /library_test\.go lines 730-760 duplicate lines 700-730 of the same file \(test file\)/);
      assert.equal(await readFile(join(f.root, "reporter-calls"), "utf8"), "one\n");
      assert.equal(state.history?.kind, "culprit");
      assert.equal(state.history.sha, f.culprit);
      assert.equal(calls.filter((call) => call === "push").length, 2);
      assert.equal(calls.filter((call) => call === "draft").length, 1);
      assert.equal(calls.filter((call) => call === "ready").length, 1);
      const pr = JSON.parse(await readFile(join(f.root, "pr.json"), "utf8"));
      assert.match(pr.head.ref, /^casefile\/[a-f0-9]{12}\/sample-1000$/);
      assert.equal(pr.head.ref, state.branch);
      assert.equal(pr.title, "sample-1000: Wrong answer");
      const log = await nightLog(f.root);
      assert.match(log, /release v1\.0\.0 good/);
      assert.match(log, /Gate failed: duplicated lines 5\.9% \(limit 3%\), library_test\.go 730-760/);
      assert.ok(log.includes(`bisect step 1, 2 commits left, ${f.culprit.slice(0, 7)} bug`));
    }
    if (mode === "limit") {
      assert.equal(await readFile(join(f.root, "waits"), "utf8"), "840000\n");
      assert.deepEqual(state.attempts, ["New go vet findings:\nexample.invalid/fixture library_test.go: old problem"]);
      assert.equal(state.fixAttempt, 2);
    }
    if (mode === "gate-unavailable") {
      const [id] = await readdir(join(f.root, "runs"));
      const dir = join(f.root, "runs", id!);
      const log = await nightLog(f.root);
      const events = await readFile(join(dir, "events.jsonl"), "utf8");
      assert.equal(log.match(/Waiting for the quality gate/g)?.length, 1);
      assert.doesNotMatch(log, /Gate poll activity changed/);
      assert.match(log, /Attempt 1: unavailable/);
      assert.match(events, /"activity":"work","journalOnly":true[^\n]*Gate poll activity changed/);
      assert.deepEqual(state.history, { kind: "history_unknown", untestableReleases: 6, steps: 7 });
      assert.equal(log.match(/release v1\.[0-5]\.0 untestable/g)?.length, 3);
      assert.equal(events.match(/"phase":"release"/g)?.length, 6);
      assert.match(log, /3 more releases untestable/);
      for (const text of [log, await readFile(join(dir, "report.md"), "utf8"), await readFile(join(f.root, "pr.json"), "utf8")]) {
        assert.match(text, /History unknown:.*6 untestable releases/);
      }
    }
  });
}
});

});

describe("late SonarQube gate", { concurrency: 3 }, () => {
  const cases = [
    ["late-pass", true, "fixed", 1], ["late-fail", true, "fixed", 2], ["late-exhausted", true, "fix_failed", 3],
    ["late-none", true, "gate_unavailable", 1], ["late-priority", true, "fixed", 1], ["late-dry", false, "fix_unchecked", 1],
  ] as const;
  for (const [mode, publish, outcome, fixes] of cases) {
    test(mode, { timeout: 35_000 }, async (t) => {
      const f = await fixture(t, mode, publish);
      if (mode === "late-pass") await run(f.root, t.signal, "gate:Gate recheck: passed.");
      if (mode === "late-fail") {
        await run(f.root, t.signal, "gate:Gate recheck: failed.");
        const night = JSON.parse(await readFile(join(f.root, ".casefile", "night.json"), "utf8")) as NightState;
        assert.equal(night.active?.id, "sample-1000");
        assert.equal(night.recheck?.attempt, 1);
        await run(f.root, t.signal, "fix:Attempt 2:");
      }
      const diagnostics = await run(f.root, t.signal);
      const state = JSON.parse(await readFile(f.state, "utf8")) as CaseState;
      assert.equal(state.outcome, outcome, diagnostics);
      const calls = (await readFile(join(f.root, "calls"), "utf8")).trim().split("\n");
      assert.equal(calls.filter((call) => call === "fix").length, fixes);
      assert.equal(calls.filter((call) => call === "draft").length, Number(publish));
      assert.equal(calls.filter((call) => call === "ready").length, Number(outcome === "fixed"));
      assert.equal(calls.filter((call) => call === "push").length, publish ? fixes : 0);
      if (mode === "late-pass") {
        assert.equal(calls.filter((call) => call === "patch").length, 1);
        const probes = (await readFile(join(f.root, "probes"), "utf8")).trim().split("\n");
        assert.deepEqual(probes, Array<string>(2).fill(`900000 ${state.candidate?.sha}`));
      }
      const log = await nightLog(f.root);
      if (mode === "late-dry") assert.doesNotMatch(log, /Gate recheck/);
      else if (mode === "late-none") {
        const probes = (await readFile(join(f.root, "probes"), "utf8")).trim().split("\n");
        assert.deepEqual(probes, [15, 30, 45, 60, 75].map((minute) => `${minute * 60_000} ${state.candidate?.sha}`));
        assert.equal(log.match(/Gate recheck: unavailable\./g)?.length, 2);
        assert.equal(log.match(/Outcome: gate_unavailable\./g)?.length, 1);
      } else if (mode === "late-priority") {
        assert.match(log, /sample-1001[^\n]*Outcome: cannot_tell\.[\s\S]*Gate recheck: passed\./);
      } else {
        const verdict = mode === "late-pass" ? "passed" : "failed";
        assert.equal(log.match(new RegExp(`Gate recheck: ${verdict}\\.`, "g"))?.length, 1);
        assert.match(log, new RegExp(`Gate recheck: ${verdict}\\.[\\s\\S]*Outcome: ${outcome}\\.`));
        const [id] = await readdir(join(f.root, "runs"));
        const nightDir = join(f.root, "runs", id!);
        const data = readReportData({ nightDir, stateDir: join(f.root, ".casefile") });
        assert.deepEqual(data.caseOrder, ["sample-1000"]);
        assert.equal(data.counts.total, 1);
        assert.equal(data.counts.fixed, Number(outcome === "fixed"));
        assert.equal((data.solved[0] ?? data.cold[0])?.outcome, outcome);
        assert.match(await readFile(join(nightDir, "report.md"), "utf8"), /SonarQube answered late/);
      }
    });
  }
});

async function nightLog(root: string): Promise<string> {
  const nights = await readdir(join(root, "runs"));
  assert.equal(nights.length, 1);
  return readFile(join(root, "runs", nights[0]!, "night.log"), "utf8");
}

describe("night recovery", { concurrency: true }, () => {
const stops = ["read:Started", "reproduce:Attempt 1", "challenge:same_bug", "history:bisect step 1",
  "fix:Attempt 1", "verify:Attempt 1", "gate:Attempt 1", "finish:Started"] as const;

test("night resumes across SIGKILL at every case step", { timeout: 58_000 }, async (t) => {
  const [control, restarted] = await Promise.all([fixture(t, "happy", true), fixture(t, "happy", true)]);
  async function finish(f: typeof control, checkpoints: readonly string[]) {
    for (const stop of checkpoints) await run(f.root, t.signal, stop);
    const diagnostics = await run(f.root, t.signal);
    const state = JSON.parse(await readFile(f.state, "utf8")) as CaseState;
    assert.equal(state.outcome, "fixed", diagnostics);
    assert.equal(state.history?.kind, "culprit");
    assert.equal(state.history.sha, f.culprit);
    assert.match(state.branch ?? "", /^casefile\/[a-f0-9]{12}\/sample-1000$/);
    return readFile(join(f.root, "calls"), "utf8");
  }
  const [reference, actual] = await Promise.all([finish(control, []), finish(restarted, stops)]);
  assert.equal(actual, reference);
  const log = await nightLog(restarted.root);
  for (const stop of stops) assert.ok(log.includes(`Picked up sample-1000 again at ${stop.split(":")[0]}.`), log);
  assert.equal(log.match(/Process stopped at/g)?.length, stops.length);
});

test("a crash after completion and a report write failure leave the night intact", { timeout: 35_000 }, async (t) => {
  const f = await fixture(t, "decline", false);
  await run(f.root, t.signal, "night:Night complete");
  assert.equal((JSON.parse(await readFile(f.state, "utf8")) as CaseState).outcome, "cannot_tell");
  assert.equal(await readFile(join(f.root, "calls"), "utf8"), "read\n");
  const [id] = await readdir(join(f.root, "runs"));
  const night = join(f.root, "runs", id!);
  await mkdir(join(night, "report.html"));
  const journal = await readFile(join(night, "events.jsonl"), "utf8");
  const diagnostics = await run(f.root, t.signal);
  assert.match(diagnostics, /Could not write the morning report/);
  assert.equal(await readFile(join(night, "events.jsonl"), "utf8"), journal);
  assert.equal(await readFile(join(f.root, "reporter-calls"), "utf8"), "one\n");
  assert.equal((JSON.parse(await readFile(join(f.root, ".casefile", "night.json"), "utf8")) as { finished: boolean }).finished, true);
});

describe("case errors", { concurrency: 3 }, () => {
  for (const [mode, step, expectedCalls] of [
    ["refused-read", "read", ["read", "read"]],
    ["refused-fix", "fix", ["read", "reproduce", "challenge", "fix", "read"]],
    ["infra-always", "read", ["read", "read", "read"]],
    ["infra-once", "challenge", ["read", "reproduce", "challenge", "read", "challenge"]],
  ] as const) {
    test(mode, { timeout: 30_000 }, async (t) => {
      const f = await fixture(t, mode, false);
      if (mode === "infra-once") await run(f.root, t.signal, `${step}:Retrying once`);
      await run(f.root, t.signal);
      const first = JSON.parse(await readFile(f.state, "utf8")) as CaseState;
      const second = JSON.parse(await readFile(join(dirname(dirname(f.state)), "sample-1001", "case.json"), "utf8")) as CaseState;
      assert.equal(first.outcome, mode === "infra-once" ? "reproduction_disputed" : "error");
      assert.equal(first.step, step);
      assert.equal(second.outcome, "cannot_tell");
      const calls = (await readFile(join(f.root, "calls"), "utf8")).trim().split("\n");
      assert.deepEqual(calls.filter((call) => !call.startsWith("repro:")), expectedCalls);
      const log = await nightLog(f.root);
      assert.doesNotMatch(log, /private|cyber_policy/);
      if (mode.startsWith("refused-")) {
        assert.equal(first.errorKind, "refused");
        assert.equal(first.reason, `Case stopped in ${step}: The model provider refused the request.`);
        assert.doesNotMatch(log, /Retrying/);
      } else {
        assert.equal(first.retried, true);
        assert.match(log, /sample-1001[^\n]*Outcome: cannot_tell\.[\s\S]*Retrying once after the rest of the backlog/);
        if (mode === "infra-always") assert.equal(log.match(/Retrying once/g)?.length, 1);
      }
    });
  }
});
});
