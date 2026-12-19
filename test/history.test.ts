import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { findCulprit } from "../src/history.ts";
import type { HistoryOptions } from "../src/history.ts";
import type { Verdict } from "../src/verdict.ts";

const good: Verdict = { kind: "good" };
const bug: Verdict = { kind: "bug" };
const skip: Verdict = { kind: "untestable", reason: "old API" };

async function setup(t: TestContext, definition: readonly (readonly [Verdict, string?])[]) {
  const repoDir = await mkdtemp(join(tmpdir(), "casefile-history-"));
  t.after(() => rm(repoDir, { recursive: true, force: true }));
  function git(...args: string[]): string {
    return execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  }
  git("init", "-q", "-b", "main", "--template=");
  git("config", "user.name", "Casefile Tests");
  git("config", "user.email", "casefile@example.test");
  git("config", "commit.gpgsign", "false");
  const verdicts = new Map<string, Verdict>();
  const counts = new Map<string, number>();
  function commit(verdict: Verdict, tag?: string) {
    const subject = `change ${verdicts.size}`;
    git("commit", "-q", "--allow-empty", "-m", subject);
    const sha = git("rev-parse", "HEAD");
    verdicts.set(sha, verdict);
    if (tag) git("tag", tag);
    return sha;
  }
  const shas = definition.map(([verdict, tag]) => commit(verdict, tag));
  function run(sha: string): Verdict {
    counts.set(sha, (counts.get(sha) ?? 0) + 1);
    const result = verdicts.get(sha);
    assert.ok(result, `unknown sha ${sha}`);
    return result;
  }
  const options: HistoryOptions = {
    repoDir, headSha: shas.at(-1)!, repro: "package repro_test", journalPath: join(repoDir, "history.jsonl"), run,
  };
  return { options, shas, git, commit, verdicts, counts, run };
}

test("finds a plain regression and reports its metadata", async (t) => {
  const { options, shas } = await setup(t, [[good, "v1.0.0"], [good], [bug], [bug, "v1.1.0"], [bug]]);
  const result = await findCulprit(options);
  assert.equal(result.kind, "culprit");
  assert.equal(result.sha, shas[2]);
  assert.equal(result.lastGood, shas[1]);
  assert.equal(result.subject, "change 2");
  assert.ok(Number.isFinite(Date.parse(result.authorDate)));
  assert.ok(result.steps >= 3);
});

test("uses the most recent good release and semver order regardless of completion order", async (t) => {
  const { options, shas, run } = await setup(t, [
    [good, "v1.0.0"], [bug, "v1.8.0"], [good, "v1.9.0"], [bug], [bug, "v1.10.0-rc.2"], [skip, "v1.10.0"], [bug],
  ]);
  const order: string[] = [];
  let running = 0;
  let peak = 0;
  const result = await findCulprit({ ...options,
    async run(sha) {
      peak = Math.max(peak, ++running);
      try {
        await delay(sha === shas[5] ? 35 : 1);
        return run(sha);
      } finally { running--; }
    },
    onEvent(event) { if (event.tag) order.push(event.tag); },
  });
  assert.equal(peak, 3);
  assert.deepEqual(order, ["v1.10.0", "v1.10.0-rc.2", "v1.9.0"]);
  assert.equal(result.kind, "culprit");
  assert.equal(result.sha, shas[3]);
});

test("reports the oldest bad release and only counts older untestable releases", async (t) => {
  const { options, shas } = await setup(t, [[skip, "v1.0.0"], [skip, "v1.1.0"], [bug, "v1.2.0"], [skip, "v1.3.0"], [bug]]);
  const result = await findCulprit(options);
  assert.equal(result.kind, "always_broken");
  assert.deepEqual(result.oldestBad, { tag: "v1.2.0", sha: shas[2] });
  assert.equal(result.olderUntestable, 2);
});

test("reports unknown history when only head was testable or no older release exists", async (t) => {
  const { options, git, shas } = await setup(t, [[skip, "v1.0.0"], [skip, "v1.1.0"], [bug, "v2.0.0"]]);
  assert.deepEqual(await findCulprit(options), { kind: "history_unknown", untestableReleases: 2, steps: 3 });
  git("tag", "-d", "v1.0.0", "v1.1.0");
  assert.deepEqual(await findCulprit({ ...options, headSha: shas[2]! }), { kind: "history_unknown", untestableReleases: 0, steps: 1 });
});

test("stops before scanning releases if head does not reproduce", async (t) => {
  const { options, shas, counts } = await setup(t, [[bug, "v1.0.0"], [good]]);
  assert.deepEqual(await findCulprit(options), { kind: "not_reproduced", sha: shas[1], verdict: good, steps: 1 });
  assert.deepEqual([...counts.keys()], [shas[1]]);
});

test("tries neighbours when the midpoint is untestable", async (t) => {
  const { options, shas, counts } = await setup(t, [[good, "v1.0.0"], [good], [skip], [good], [bug]]);
  const result = await findCulprit(options);
  assert.equal(counts.get(shas[2]!), 1);
  assert.equal(result.kind, "culprit");
  assert.equal(result.sha, shas[4]);
});

test("returns every remaining suspect when no interior commit is testable", async (t) => {
  const { options, shas } = await setup(t, [[good, "v1.0.0"], [skip], [skip], [bug]]);
  assert.deepEqual(await findCulprit(options), {
    kind: "suspects", suspects: shas.slice(1), lastGood: shas[0], firstBad: shas[3], steps: 4,
  });
});

test("bisects merges on the first-parent chain and ignores unreachable tags", async (t) => {
  const { options, shas, git, commit, verdicts, counts } = await setup(t, [[good, "v1.0.0"], [good]]);
  git("tag", "-a", "v1.1.0", "-m", "annotated");
  git("switch", "-q", "-c", "unmerged");
  const unmerged = commit(good, "v99.0.0");
  git("switch", "-q", "-c", "feature", shas[0]!);
  const feature = commit(bug);
  git("switch", "-q", "main");
  git("merge", "-q", "--no-ff", "feature", "-m", "merge feature");
  const merged = git("rev-parse", "HEAD");
  verdicts.set(merged, bug);
  const headSha = commit(bug);
  const result = await findCulprit({ ...options, headSha });
  assert.equal(result.kind, "culprit");
  assert.equal(result.sha, merged);
  assert.equal(counts.has(feature), false);
  assert.equal(counts.has(unmerged), false);
});

test("searches the commit graph when the good release is on a merged side branch", async (t) => {
  const { options, shas, git, commit, verdicts } = await setup(t, [[good], [bug]]);
  git("switch", "-q", "-c", "feature", shas[0]!);
  const side = commit(good, "v1.0.0");
  git("switch", "-q", "main");
  git("merge", "-q", "--no-ff", "feature", "-m", "merge feature");
  const headSha = git("rev-parse", "HEAD");
  verdicts.set(headSha, bug);
  const result = await findCulprit({ ...options, headSha });
  assert.equal(result.kind, "culprit");
  assert.equal(result.lastGood, side);
  assert.equal(result.sha, shas[1]);
});

test("resumes after SIGKILL without rerunning a durable verdict and repairs a torn line", { timeout: 7_000 }, async (t) => {
  const { options, shas, verdicts, counts, run } = await setup(t, [[good, "v1.0.0"], [good], [good], [bug], [bug], [bug]]);
  const worker = fileURLToPath(new URL("./history-worker.ts", import.meta.url));
  const log = join(options.repoDir, "calls");
  const child = spawn(process.execPath, [worker, JSON.stringify({ ...options, verdicts: [...verdicts], log })], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => { child.kill("SIGKILL"); });
  const exited = once(child, "exit");
  assert.deepEqual(await Promise.race([
    once(child.stdout, "data").then(([data]) => String(data).trim()), exited,
  ]), "ready");
  child.kill("SIGKILL");
  await exited;
  const firstCalls = (await readFile(log, "utf8")).trim().split("\n");
  assert.equal(firstCalls.length, 3);
  await appendFile(options.journalPath, '{"sha":"torn');
  const cached: string[] = [];
  const result = await findCulprit({ ...options, run, onEvent(event) { if (event.cached) cached.push(event.sha); } });
  assert.equal(result.kind, "culprit");
  assert.equal(result.sha, shas[3]);
  assert.deepEqual(cached, firstCalls);
  for (const sha of firstCalls) assert.equal(counts.has(sha), false);
  for (const line of (await readFile(options.journalPath, "utf8")).trim().split("\n")) JSON.parse(line);
  await findCulprit({ ...options, repro: "different reproduction", run });
  assert.equal(counts.get(options.headSha), 1);
});
