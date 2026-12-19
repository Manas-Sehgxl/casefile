import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import type { Outcome } from "../src/case-state.ts";
import { readReportData } from "../src/report-data.ts";
import { renderReportHtml } from "../src/report-html.ts";
import { renderReportMarkdown, renderReportMessage, sendReportMessage } from "../src/report-text.ts";
import { writeNightReport } from "../src/report.ts";
import type { RunEvent } from "../src/run-log.ts";

const fixtureDir = fileURLToPath(new URL("./fixtures/report/", import.meta.url));
const night = "20261219T120945228Z";
const at = (minute: number) => new Date(Date.UTC(2026, 11, 19, 12, minute)).toISOString();
const sha = (position: number) => position.toString(16).padStart(7, "0").padEnd(40, "a");
const source = 'func TestCasefileRepro(t *testing.T) { t.Fatal("CASEFILE_BUG: disabled function ran") }';
const reproHash = createHash("sha256").update(source).digest("hex");
const output = [
  { Action: "run", Test: "TestCasefileRepro", Package: "fixture" },
  { Action: "output", Test: "TestCasefileRepro", Package: "fixture", Output: "    repro_test.go:1: CASEFILE_BUG: disabled function ran\n" },
  { Action: "fail", Test: "TestCasefileRepro", Package: "fixture" },
].map((value) => JSON.stringify(value)).join("\n");
const culprit = { kind: "culprit", sha: sha(153), subject: "Change a parser check", authorDate: at(0), lastGood: sha(152), steps: 8 };
const row = (minute: number, data: Partial<RunEvent>): RunEvent => ({ at: at(minute), step: "night", activity: "work", message: "Not a source of facts", ...data });

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "casefile-report-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = { nightDir: join(root, night), stateDir: join(root, "state") };
  mkdirSync(paths.nightDir);
  function events(entries: RunEvent[], tail = "") {
    writeFileSync(join(paths.nightDir, "events.jsonl"), `${entries.map((entry) => `${JSON.stringify(entry)}\n`).join("")}${tail}`);
  }
  function add(n: number, outcome: Outcome, extra: Record<string, unknown> = {}) {
    const id = `expr-${n}`;
    const dir = join(paths.stateDir, "cases", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "case.json"), JSON.stringify({ report: { number: n, title: `Case ${n}` }, outcome, ...extra }));
    return { id, dir };
  }
  return { root, paths, events, add };
}

const pr = (number: number) => ({ number, repo: "crew/library", state: "open" });

test("the real sample uses journal evidence, never log messages", () => {
  const data = readReportData({ nightDir: join(fixtureDir, night), stateDir: join(fixtureDir, "state") });
  assert.deepEqual(data.counts, { total: 2, fixed: 1, cold: 1, pullRequests: 1, disputes: 0 });
  assert.equal(data.headline, "One bug fixed, one still at large");
  assert.equal(data.evidence?.case.culprit?.sha, "552eb1baa42c6d65a9de22f65b2922fdc145541f");
  assert.equal(data.evidence?.rows.length, 9);
  assert.match(data.evidence!.caption, /original range is missing/);
  assert.match(data.evidence!.case.failure!.line, /^repro_test.go:64: CASEFILE_BUG:/);
  assert.equal(data.cold[0]?.status, "Case state is missing.");
  assert.equal(data.actions[0]?.url, "https://github.com/manas-sehgxl/expr-night-shift/pull/3");
  assert.match(data.closing.join(" "), /456,433 input, 6,103 output, 1,119 reasoning/);
  assert.match(renderReportMessage(data), /It did not merge anything\./);
});

test("full night keeps first tie, honest hour slices, actions, and a 300-commit range", (t) => {
  const f = setup(t);
  const a = f.add(7, "fixed", { history: culprit, repro: { source, output }, pr: pr(2) });
  const b = f.add(2, "fixed", { history: { ...culprit, sha: sha(12) } });
  const c = f.add(3, "reproduction_disputed", { reason: "The test checks extra behavior." });
  const d = f.add(4, "fix_failed", { feedback: "The fix broke another test.", pr: pr(4) });
  const range = Array.from({ length: 300 }, (_, i) => sha(i));
  const observations = [{ sha: sha(153), verdict: { kind: "bug" } }, { sha: sha(152), verdict: { kind: "good" } },
    { sha: sha(154), verdict: { kind: "untestable", reason: "Could not build" } }, { sha: sha(304), verdict: { kind: "good" } }];
  writeFileSync(join(a.dir, "history.jsonl"), [...observations.map((entry) => ({ ...entry, reproHash })),
    { ...observations[0], reproHash: "0".repeat(64) }].map((entry) => JSON.stringify(entry)).join("\n") + '\n{"torn":');
  const call = { id: "read", usage: { inputTokens: 15, outputTokens: 3 } };
  f.events([row(0, { kind: "start" }), row(2, { caseId: a.id, range, call }), row(3, { caseId: a.id, call }),
    row(12, { caseId: b.id }), row(25, { caseId: c.id }), row(30, { kind: "stop" }), row(45, { kind: "restart" }),
    row(48, { caseId: d.id }), row(50, { activity: "waiting", message: "not parsed" }), row(70, { kind: "complete" })], '{"torn":');
  const data = writeNightReport(f.paths);
  assert.equal(data.headline, "Two bugs fixed, two still at large");
  assert.equal(data.evidence?.case.id, a.id);
  assert.equal(data.evidence?.heading, `How the crew found ${sha(153).slice(0, 7)} among 300 commits`);
  assert.equal(data.evidence?.grouping, "Each cell groups up to 11 commits.");
  assert.equal(data.evidence?.columns, 28);
  assert.deepEqual(data.evidence?.rows.map(({ cell }) => cell), [13, 13, 14, undefined]);
  assert.equal(data.timeline.hours.length, 2);
  assert.equal(data.timeline.waiting, 20 * 60_000);
  assert.equal(data.timeline.work, 35 * 60_000);
  assert.equal(data.timeline.gap, 15 * 60_000);
  assert.match(data.timeline.marks.join(" "), /12:30:00 UTC: The process stopped.*12:45:00 UTC: The process started again/);
  assert.match(data.closing.join(" "), /15 input, 3 output, missing reasoning/);
  assert.deepEqual(data.actions.map(({ id }) => id), [a.id, c.id, d.id]);
  const html = readFileSync(join(f.paths.nightDir, "report.html"), "utf8");
  assert.match(html, /role="img" aria-label="A beetle holds a sign for commit/);
  assert.match(html, /href="#expr-3"/);
  assert.match(html, /https:\/\/github.com\/crew\/library\/pull\/4/);
  assert.match(html, /The fix broke another test/);
  assert.match(html, /repro_test.go:1: CASEFILE_BUG: disabled function ran/);
  assert.match(html, /Outside this range/);
  assert.equal((html.match(/<details id=/g) ?? []).length, 2);
  assert.match(readFileSync(join(f.paths.nightDir, "report.md"), "utf8"), /groups up to 11 commits/);
});

test("one, zero, all fixed, no fixes, and forty cases", (t) => {
  for (const [total, fixed] of [[0, 0], [1, 0], [2, 2], [40, 20]] as const) {
    const f = setup(t);
    const cases = Array.from({ length: total }, (_, i) => f.add(i + 1, i < fixed ? "fixed" : "not_reproduced", { pr: pr(i + 1) }));
    f.events([row(0, { kind: "start" }), ...cases.map(({ id }, i) => row(i + 1, { caseId: id })), row(total + 1, { kind: "complete" })]);
    const data = readReportData(f.paths);
    assert.equal(data.counts.total, total);
    assert.equal(data.counts.fixed, fixed);
    assert.equal(data.counts.cold, total - fixed);
    const html = renderReportHtml(data);
    assert.equal(html.includes('id="cold"'), total > fixed);
    assert.ok(html.indexOf('id="timeline"') < html.indexOf('id="needs"'));
    assert.doesNotMatch(html, /class="mug"/);
    assert.equal((html.match(/<article id=/g) ?? []).length, total - fixed);
    assert.equal((html.match(/<details id=/g) ?? []).length, fixed);
    const message = renderReportMessage(data);
    assert.ok(message.length < 1500);
    if (total === 0) assert.equal(data.headline, "Zero bugs fixed, zero still at large");
    if (total === 1) assert.equal(data.headline, "Zero bugs fixed, one still at large");
  }
});

test("hostile titles, failure reasons and links stay inert", (t) => {
  const f = setup(t);
  const hostile = '<script>alert("bad")</script> [click](javascript:bad) \u202E@everyone';
  const a = f.add(1, "fixed", { report: { title: hostile }, history: { ...culprit, subject: hostile },
    repro: { source, output: output.replace("disabled function ran", "<img onerror=bad>") },
    pr: { repo: "crew/..", number: 7, state: "open" } });
  const b = f.add(2, "error", { reason: hostile, report: { title: "Fallback" }, pr: { repo: "crew/library", number: -7, state: "open" } });
  f.events([row(0, { caseId: a.id, kind: "title", title: "x".repeat(1000) }),
    row(1, { caseId: b.id, kind: "title", title: "Bad\u202E title" }), row(2, { kind: "complete" })]);
  const data = readReportData(f.paths);
  assert.equal(data.cold[0]?.title, "Fallback");
  assert.equal(data.solved[0]?.title, hostile.replace("\u202E", ""));
  assert.equal(data.actions.length, 0);
  const html = renderReportHtml(data);
  const markdown = renderReportMarkdown(data);
  assert.doesNotMatch(html, /<script|<img|\u202E|href="javascript:|x{100}/);
  assert.match(html, /&lt;script&gt;alert\(&quot;bad&quot;\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img onerror=bad&gt;/);
  assert.doesNotMatch(markdown, /<script|\[click\]\(javascript:|\u202E|@everyone/);
  assert.doesNotMatch(renderReportMessage(data), /@everyone/);
});

test("CLI rebuilds offline and reports missing values without guessing", (t) => {
  const f = setup(t);
  const entry = fileURLToPath(new URL("../src/report.ts", import.meta.url));
  const config = join(f.root, "report.json");
  writeFileSync(config, JSON.stringify({ runsDir: ".", stateDir: "state", targets: [{ repoDir: "no checkout" }] }));
  const args = [entry, night, "--config", config];
  const result = execFileSync(process.execPath, args, { encoding: "utf8" });
  assert.match(result, /Wrote/);
  assert.match(readFileSync(join(f.paths.nightDir, "report.html"), "utf8"), /The event journal is missing/);
  assert.match(readFileSync(join(f.paths.nightDir, "report-message.txt"), "utf8"), /Work time: missing/);
  assert.throws(() => execFileSync(process.execPath, [entry, "../state"], { stdio: "pipe" }), /Usage: npm run report/);
  const a = f.add(13, "fixed", { history: { kind: "culprit", sha: sha(1) } });
  f.events([row(0, { caseId: a.id })]);
  const data = readReportData(f.paths);
  assert.match(renderReportHtml(data), /History journal evidence is missing/);
  assert.match(renderReportHtml(data), /Failure line missing/);
  assert.match(renderReportMarkdown(data), /Commit date missing|Author date&#58; missing/);
});

test("optional webhooks disable mentions and reject unexpected endpoints", async () => {
  const payloads: unknown[] = [];
  const send: typeof fetch = async (_input, options) => {
    assert.equal(options?.method, "POST");
    assert.equal(options.redirect, "error");
    payloads.push(JSON.parse(String(options.body)) as unknown);
    return new Response(null, { status: 204 });
  };
  await sendReportMessage("@everyone <!channel>", "https://discord.com/api/webhooks/123/token", send);
  await sendReportMessage("@everyone <!channel>", "https://hooks.slack.com/services/A/B/C", send);
  assert.deepEqual(payloads, [{ content: "@everyone <!channel>", allowed_mentions: { parse: [] }, flags: 4 },
    { text: "@everyone &lt;!channel&gt;", mrkdwn: false, link_names: false, parse: "none", unfurl_links: false, unfurl_media: false }]);
  await assert.rejects(sendReportMessage("message", "https://discord.com.evil.invalid/api/webhooks/123/token", send), /Invalid report webhook URL/);
  assert.equal(payloads.length, 2);
});
