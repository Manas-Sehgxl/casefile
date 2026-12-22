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
import { makeReportFixture } from "./fixtures/report-night.ts";

const fixtureDir = fileURLToPath(new URL("./fixtures/report/", import.meta.url));
const night = "20261219T120945228Z";
const at = (minute: number) => new Date(Date.UTC(2026, 11, 19, 12) + minute * 60_000).toISOString();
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
  const paths = { nightDir: join(root, "runs", night), stateDir: join(root, "state") };
  mkdirSync(paths.nightDir, { recursive: true });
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
  assert.match(data.notes.join(" "), /full list of commits searched/);
  assert.match(data.evidence!.case.failure!.line, /^repro_test.go:64: CASEFILE_BUG:/);
  assert.equal(data.cold[0]?.status, "Outcome unknown.");
  assert.equal(data.evidence?.case.culprit?.url, "https://github.com/manas-sehgxl/expr-night-shift/commit/552eb1baa42c6d65a9de22f65b2922fdc145541f");
  assert.equal(data.actions[0]?.url, "https://github.com/manas-sehgxl/expr-night-shift/pull/3");
  assert.match(data.closing.join(" "), /456,433 input, 6,103 output, 1,119 reasoning/);
  assert.match(renderReportMessage(data), /^One bug fixed, one still at large\nNeeds you\n[^\n]+\n[^\n]+ recommendation: Review the pull request\.\nCold cases\n[^\n]+\nTotals: 2 reports · 1 fixed · 1 still at large\.\n$/);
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
    row(48, { caseId: d.id }), row(50, { step: "gate", activity: "waiting", message: "not parsed" }),
    row(50.25, { step: "gate", journalOnly: true }), row(50.5, { step: "gate", journalOnly: true, activity: "waiting" }),
    row(70, { kind: "complete" })], '{"torn":');
  const legacy = "Sending SIGKILL to the night process group (planned crash test).";
  writeFileSync(join(f.paths.nightDir, "supervisor.log"), [
    { at: at(34), message: legacy }, { at: at(35), message: "The night was stopped with SIGKILL (planned crash test)." },
  ].map((entry) => `${JSON.stringify(entry)}\n`).join(""));
  const data = writeNightReport(f.paths);
  assert.ok(data.supervision?.some((line) => line.endsWith(legacy)));
  assert.ok(renderReportMarkdown(data).split("Supervisor and night restarts")[1]?.includes(legacy));
  assert.equal(data.headline, "Two bugs fixed, two still at large");
  assert.equal(data.evidence?.case.id, a.id);
  assert.equal(data.evidence?.heading, `How the crew found ${sha(153).slice(0, 7)} among 300 commits`);
  assert.equal(data.evidence?.grouping, "Each cell groups up to 11 commits.");
  assert.equal(data.evidence?.columns, 28);
  assert.deepEqual(data.evidence?.rows.map(({ cell }) => cell), [13, 13, 14, undefined]);
  assert.equal(data.timeline.cases.size, 4);
  assert.ok(data.timeline.ticks.length >= 1);
  assert.ok(data.timeline.ticks.every(({ left }) => left >= 0 && left <= 100));
  assert.equal(data.timeline.waiting, 19.75 * 60_000);
  assert.equal(data.timeline.work, 35.25 * 60_000);
  assert.equal(data.timeline.gap, 15 * 60_000);
  assert.deepEqual(data.timeline.marks.map(({ kind }) => kind), ["stop", "stop", "restart"]);
  assert.match(data.timeline.marks[1]!.label, /SIGKILL \(planned crash test\)/);
  assert.ok(data.timeline.marks[0]!.left < data.timeline.marks[1]!.left);
  assert.match(data.closing.join(" "), /15 input, 3 output/);
  assert.deepEqual(data.actions.map(({ id }) => id), [a.id, c.id, d.id]);
  const html = readFileSync(join(f.paths.nightDir, "report.html"), "utf8");
  assert.ok(html.split("Supervisor and night restarts")[1]?.includes(legacy));
  assert.match(html, /class="story" aria-labelledby="evidence"/);
  assert.match(html, /<dt>Library<\/dt>/);
  assert.match(html, /class="mark stop layout-\d+" title="[^"]*SIGKILL \(planned crash test\)/);
  assert.match(html, /class="mark restart layout-\d+"/);
  assert.match(html, /href="#expr-3"/);
  assert.match(html, /https:\/\/github.com\/crew\/library\/pull\/4/);
  assert.match(html, /The fix broke another test/);
  assert.match(html, /repro_test.go:1: CASEFILE_BUG: disabled function ran/);
  assert.match(html, /Outside this range/);
  assert.equal((html.match(/<details id=/g) ?? []).length, 4);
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
    assert.equal(html.includes('id="cold"'), false); // All of these cases have a PR, even without a fix.
    assert.equal(html.includes('id="timeline"'), total > 0);
    assert.equal(html.includes('id="needs"'), total > 0);
    if (total) assert.ok(html.indexOf('id="needs"') < html.indexOf('id="timeline"'));
    assert.doesNotMatch(html, /<section class="story"|id="score"/);
    assert.equal((html.match(/<details id=/g) ?? []).length, total);
    assert.equal((html.match(/class="tile /g) ?? []).length, total);
    const message = renderReportMessage(data);
    assert.ok(message.length < 1500);
    if (total === 0) {
      assert.equal(data.headline, "No bug reports tonight");
      assert.ok(Buffer.byteLength(html) < 250_000);
      assert.equal((html.match(/data:font\/woff2;base64,/g) ?? []).length, 6);
      assert.doesNotMatch(html, /class="markers|class="bar waiting/);
    }
    if (total === 1) assert.equal(data.headline, "No bugs fixed, one still at large");
    if (total === 2) assert.equal(data.headline, "Two bugs fixed, none at large");
  }
});

test("hostile titles, failure reasons and links stay inert", (t) => {
  const f = setup(t);
  const hostile = '<script>alert("bad")</script> [click](javascript:bad) \u202E@everyone';
  const a = f.add(1, "fixed", { report: { title: hostile }, history: { ...culprit, subject: hostile }, target: { githubRepo: "crew/.." },
    repro: { source, output: output.replace("disabled function ran", "<img onerror=bad>") },
    pr: { repo: "crew/..", number: 7, state: "open" } });
  const b = f.add(2, "error", { reason: hostile, report: { title: "Fallback" }, pr: { repo: "crew/library", number: -7, state: "open" } });
  f.events([row(0, { caseId: a.id, kind: "title", title: "x".repeat(1000) }),
    row(1, { caseId: b.id, kind: "title", title: "Bad\u202E title" }), row(2, { kind: "complete" })]);
  const data = readReportData(f.paths);
  assert.equal(data.cold[0]?.title, "Fallback");
  assert.equal(data.solved[0]?.title, hostile.replace("\u202E", ""));
  assert.equal(data.actions.length, 0);
  assert.equal(data.evidence?.case.culprit?.url, undefined);
  const html = renderReportHtml(data);
  const markdown = renderReportMarkdown(data);
  assert.doesNotMatch(html, /<script|<img|\u202E|href="javascript:|x{100}/);
  const escapedTitle = /&lt;script&gt;alert\(&quot;bad&quot;\)&lt;\/script&gt;/;
  assert.match(html.match(/<ol class="grid"[^>]*>[\s\S]*?<\/ol>/)![0], escapedTitle);
  assert.match(html.match(/<details id="expr-1">[\s\S]*?<\/summary>/)![0], escapedTitle);
  assert.match(html.match(/<details id="expr-1">[\s\S]*?<\/dl>/)![0].split('<dl class="sbar">')[1]!, escapedTitle);
  assert.match(html, /&lt;img onerror=bad&gt;/);
  assert.doesNotMatch(markdown, /<script|\[click\]\(javascript:|\u202E/);
  assert.match(markdown, /`@everyone`/);
  assert.doesNotMatch(renderReportMessage(data), /@everyone/);
});

test("CLI rebuilds offline and reports missing values without guessing", (t) => {
  const f = setup(t);
  const entry = fileURLToPath(new URL("../src/report.ts", import.meta.url));
  const config = "report.json";
  writeFileSync(join(f.root, config), JSON.stringify({ runsDir: "runs", stateDir: "state", targets: [{ repoDir: "no checkout" }] }));
  const args = [entry, night, "--config", config];
  const result = execFileSync(process.execPath, args, { cwd: f.root, encoding: "utf8" });
  assert.match(result, /Wrote/);
  assert.match(readFileSync(join(f.paths.nightDir, "report.html"), "utf8"), /<footer[^>]*><p>There are no saved records for this night/);
  assert.match(readFileSync(join(f.paths.nightDir, "report-message.txt"), "utf8"), /Totals are unknown/);
  assert.throws(() => execFileSync(process.execPath, [entry, "../state"], { stdio: "pipe" }), /Usage: npm run report/);
  const a = f.add(13, "fixed", { history: { kind: "culprit", sha: sha(1) } });
  f.events([row(0, { caseId: a.id })]);
  const data = readReportData(f.paths);
  assert.match(renderReportHtml(data), /<footer[\s\S]*The records don’t show how the night ended, which commits were tested, and all the details of the failing test/);
  assert.doesNotMatch(renderReportHtml(data), />Failing test</);
  assert.doesNotMatch(renderReportMarkdown(data), /Author date/);
});

test("the six- and twenty-five-case fixtures render the whole night and tuck long failures away", (t) => {
  const { root } = setup(t);
  for (const count of [6, 25] as const) {
    const data = writeNightReport(makeReportFixture(root, count));
    const html = renderReportHtml(data);
    assert.equal(data.counts.total, count);
    assert.equal(data.intro[1], count === 6 ? "Both fixes are ready for your review." : "Nine fixes are ready for your review.");
    assert.equal(data.timeline.cases.size, count);
    assert.equal(data.timeline.idle.length, 1);
    assert.equal(data.timeline.gap, 5 * 60_000);
    assert.equal(data.notes.length, 1);
    for (const outcome of ["fixed", "fix_failed", "reproduction_disputed", "cannot_tell", "error"]) {
      assert.ok([...data.solved, ...data.cold].some((row) => row.outcome === outcome));
    }
    assert.match(html, /How the crew found bcb2d51 among 32 commits/);
    assert.match(html, /Before narrowing the search, the crew checked v1\.18\.0 and v1\.17\.6\./);
    assert.equal(data.evidence?.rows.length, 4);
    assert.match(html, /14 left/);
    assert.match(html, /Still a suspect.*Test passed: no bug yet.*Test failed: the bug is here/);
    assert.match(html, /<dt>Committed<\/dt><dd>18 September 2025/);
    assert.match(html, /class="failure"><code><bdi>[^<]+…<\/bdi><\/code><\/p><details><summary>See the test<\/summary>/);
    assert.equal((html.match(/should have returned the integer 2/g) ?? []).length, 1);
    assert.doesNotMatch(html, /The journal lists|Zero disputes|typed stop|No completion was recorded|Saved test source/);
    const message = renderReportMessage(data);
    assert.ok(message.length < 1500);
    assert.ok(message.indexOf("Needs you") < message.indexOf("Cold cases"));
    assert.match(message, new RegExp(`\\nTotals: ${count} reports[^\\n]+\\n$`));
  }
});

test("timeline uses the host's local clock, including half-hour offsets and an inferred stop", () => {
  const url = new URL("../src/report-time.ts", import.meta.url);
  const events = [row(0, { kind: "start", caseId: "expr-1" }), row(45, { kind: "restart" }), row(70, { kind: "complete" })];
  const program = `import { buildTimeline } from ${JSON.stringify(url.href)}; console.log(JSON.stringify(buildTimeline(${JSON.stringify(events)})));`;
  const result = execFileSync(process.execPath, ["--input-type=module", "-e", program], { encoding: "utf8", env: { ...process.env, TZ: "Asia/Kolkata" } });
  const timeline = JSON.parse(result) as ReturnType<typeof import("../src/report-time.ts").buildTimeline>;
  assert.match(timeline.zone, /^Asia\/(?:Kolkata|Calcutta)$/);
  assert.equal(timeline.ticks[0]?.label, "18:00");
  assert.deepEqual(timeline.marks.map(({ label }) => label), ["17:30 · Last activity before the stop", "18:15 · Started again"]);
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
