import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { appendLine } from "../src/durable.ts";
import { readReportData } from "../src/report-data.ts";
import { renderReportHtml } from "../src/report-html.ts";
import { renderReportMarkdown } from "../src/report-text.ts";
import { buildTimeline } from "../src/report-time.ts";
import type { RunEvent } from "../src/run-log.ts";
import { summarizeScore } from "../src/score-data.ts";
import { makeReportFixture } from "./fixtures/report-night.ts";

function fixturePaths(t: TestContext, count: 6 | 25 = 6) {
  const root = mkdtempSync(join(tmpdir(), "casefile-stage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return makeReportFixture(root, count);
}

const fixture = (t: TestContext, count: 6 | 25 = 6) => readReportData(fixturePaths(t, count));

function section(html: string, id: string): string {
  return html.split(`aria-labelledby="${id}">`)[1]?.split("</section>")[0] ?? "";
}

test("poster groups each case once; review rows rank wrong, gate, partial, match, then cannot compare", (t) => {
  const data = fixture(t, 25);
  const [match, more, wrong, nocmp, secondMatch] = data.solved;
  const [gate, , thin, refused] = data.cold;
  gate!.pr = { url: "https://github.com/crew/library/pull/7", open: true, number: 7, draft: true };
  refused!.refused = true;
  data.score = summarizeScore("fixture", [
    { case: match!.id, result: "matches", hint: false },
    { case: secondMatch!.id, result: "matches", hint: false },
    { case: more!.id, result: "fixes the report, differs from the maintainers", hint: false },
    { case: wrong!.id, result: "wrong", hint: false },
    { case: nocmp!.id, result: "cannot compare", hint: false },
    { case: thin!.id, result: "right to decline", hint: false },
  ]);
  data.hints = new Set(data.caseOrder ?? []);
  const html = renderReportHtml(data);
  const poster = section(html, "headline");
  const tiles = [...poster.matchAll(/<li class="layout-\d+" title="[^"]*"><a href="#([^"]+)"><svg class="tile (\w+)"[^>]*>(.*?)<\/svg><span class="sr">([^<]+)<\/span>/g)];
  assert.equal(tiles.length, data.counts.total);
  assert.equal(new Set(tiles.map((tile) => tile[1])).size, data.counts.total);
  const groups = ["match", "more", "wrong", "nocmp", "gate", "thin", "refused"];
  assert.deepEqual([...new Set(tiles.map((tile) => tile[2]))], ["match", "more", "wrong", "nocmp", "fixed", "gate", "thin", "refused", "disputed"]);
  const cases = [match, more, wrong, nocmp, gate, thin, refused];
  const artwork = [/r="46"/, /class="b"/, /fill-rule="evenodd"/, /class="c"/, /M50 6L96 94H4z/, /r="14"/, /class="o"/];
  cases.forEach((row, index) => {
    const tile = tiles.find((tile) => tile[1] === row!.id)!;
    assert.equal(tile[2], groups[index]);
    assert.match(tile[3]!, artwork[index]!);
  });
  const counts = [...poster.matchAll(/<li><svg class="m (\w+)"[\s\S]*?<\/svg><span>[^<]+<\/span>.*?<b>(\d+)<\/b><\/li>/g)];
  assert.equal(counts.reduce((sum, entry) => sum + Number(entry[2]), 0), data.counts.total);
  for (const [, group, count] of counts) assert.equal(Number(count), tiles.filter((tile) => tile[2] === group).length);
  assert.match(poster, /Bug reports<\/span>.*<b>25<\/b>/);
  assert.match(poster, /NIGHT · 21\.12\.2026/);
  assert.match(poster, /class="time">[^<]+<\/p>/);
  assert.doesNotMatch(poster, /class="intro"/);
  const review = section(html, "needs");
  assert.deepEqual([...review.matchAll(/<div class="dossier" id="([^"]+)"/g)].slice(0, 6).map(([, id]) => id),
    [wrong, gate, more, match, secondMatch, nocmp].map((row) => row!.id));
  assert.equal((review.match(/<details[^>]* open>/g) ?? []).length, 0);
  assert.ok(html.includes(`href="#${wrong!.id}"`));
  assert.deepEqual([...review.matchAll(/class="sc">([^<]+)<\/span>/g)].map(([, label]) => label).slice(0, 6),
    ["Wrong", "Not fixed", "Partly matches", "Matches the maintainers", "Matches the maintainers", "Can’t compare"]);
  assert.match(section(html, "score"), /This night was not pre-registered\./);
  assert.doesNotMatch(html, /tabindex/);
  assert.match(html, /\.diff\{[^}]*white-space:pre-wrap/);
  assert.doesNotMatch(html, /\.diff\{[^}]*max-height/);
  const grid = html.match(/<ol class="grid"[\s\S]*?<\/ol>/)?.[0] ?? "";
  const posterShapes = [...grid.matchAll(/<svg class="tile (\w+)"/gu)].map(([, group]) => group);
  const suggestedShapes = [...section(html, "score").matchAll(/<span class="units">([\s\S]*?)<\/span>/gu)][0]?.[1] ?? "";
  assert.deepEqual([...suggestedShapes.matchAll(/<svg class="m (\w+)"/gu)].map(([, group]) => group), posterShapes);
});

test("score rows sort by verdict and keep diagnostics in one disclosure per case", (t) => {
  const data = fixture(t, 25);
  const [match, more, wrong, nocmp] = data.solved;
  const [, , declined, refused] = data.cold;
  refused!.refused = true;
  data.score = summarizeScore("fixture", [
    { case: refused!.id, result: "cannot compare", hint: false },
    { case: nocmp!.id, result: "cannot compare", hint: false,
      a: { kind: "cannot compare", reason: "Go build failed: <bad>" },
      b: { kind: "cannot compare", reason: "api/prometheus/v1: Go build failed: undefined: vm.CastKind" } },
    { case: declined!.id, result: "right to decline", hint: false },
    { case: match!.id, result: "matches", hint: true, outcome: "fixed", note: "Upstream pull request #12",
      a: { kind: "pass" }, b: { kind: "pass" }, crewReproOnFix: { kind: "pass", reason: "reproduction evidence" },
      culprit: { sha: "840220c" + "a".repeat(33), ancestor: true, reproduction: { kind: "pass", reason: "parent evidence" } } },
    { case: more!.id, result: "fixes the report, differs from the maintainers", hint: false, a: { kind: "fail" }, b: { kind: "pass" } },
    { case: wrong!.id, result: "wrong", hint: false, b: { kind: "cannot compare", reason: "No usable saved crew reproduction." } },
  ]);
  const html = section(renderReportHtml(data), "score");
  const rows = [...html.matchAll(/<tbody>(.*?)<\/tbody>/gs)].map(([, row]) => row!);
  assert.deepEqual(rows.map((row) => row.match(/scope="row" class="cid">([^<]+)/)?.[1]),
    [wrong, more, match, nocmp, declined, refused].map((row) => row!.id));
  const [wrongCells, moreCells, matchCells, nocmpCells] = rows.map((row) => row.split("</tr>")[0]!);
  assert.match(wrongCells!, /<td>Not run<\/td><td>No crew test<\/td><td class="guilty">—/);
  assert.match(moreCells!, /<td class="bad">Fails<\/td><td>Passes<\/td>/);
  assert.match(matchCells!, /<td class="guilty"><code>840220c<\/code> confirmed<\/td>/);
  assert.match(nocmpCells!, /<td>Doesn’t build<\/td><td>Doesn’t build<\/td>/);
  assert.doesNotMatch(`${matchCells}${nocmpCells}`, /evidence|Go build failed|Upstream pull request|Hint|Crew outcome|Ancestor of fix/);
  for (const row of rows) assert.equal((row.match(/<summary>Details<\/summary>/g) ?? []).length, 1);
  assert.match(rows[3]!, /A: cannot compare: Go build failed: &lt;bad&gt;/);
  for (const detail of ["Upstream pull request #12", "Crew outcome: fixed", "Crew reproduction on crew fix: pass: reproduction evidence",
    "Ancestor of fix: Yes", "Reproduction on culprit’s parent: pass: parent evidence"]) assert.ok(rows[2]!.includes(detail), detail);
  assert.doesNotMatch(rows.join(" "), /Hint: Yes/);
});

test("the hint note is absent when no report matches", (t) => {
  const data = fixture(t, 25);
  const id = data.solved[0]!.id;
  data.score = summarizeScore("fixture", [{ case: id, result: "wrong", hint: true }]);
  data.hints = new Set([id]);
  const score = section(renderReportHtml(data), "score");
  assert.match(score, /Did the report give the answer away\?/);
  assert.doesNotMatch(score, /Every match came from a report with a hint/);
});

test("failure previews preserve whitespace boundaries and keep long hostile output inert", (t) => {
  const data = fixture(t);
  const evidence = data.evidence!;
  const token = "x".repeat(100);
  const hostile = "bad\u00a0\t" + "x".repeat(100_000) + "<script>alert(1)</script>";
  const cases = [
    [token, token],
    [token + "x", "See the full failure below."],
    [token + "\u00a0x", `${token}…`],
    [hostile, "bad…"],
  ] as const;
  for (const [line, preview] of cases) {
    evidence.case.failure = { test: "TestCasefileRepro", line };
    const story = section(renderReportHtml(data), "evidence");
    assert.ok(story.includes(`<p class="failure"><code><bdi>${preview}</bdi></code></p>`));
    assert.equal(story.includes('<pre class="failure">'), line !== preview);
    assert.doesNotMatch(story, /<script>/u);
    if (line === hostile) assert.ok(story.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  }
  evidence.case.actual = "Effect `in` and <b>";
  const facts = section(renderReportHtml(data), "evidence");
  assert.match(facts, /<dt>Effect<\/dt><dd>Effect <code>in<\/code> and &lt;b&gt;<\/dd>/);
});

const stamp = (minute: number) => new Date(Date.UTC(2026, 11, 21, 12, minute)).toISOString();
const time = (minute: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(stamp(minute)));
const event = (minute: number, fields: Partial<RunEvent> = {}): RunEvent =>
  ({ at: stamp(minute), step: "night", activity: "work", message: "Fixture", ...fields });

test("timeline ends case bars at their outcomes and draws backlog waiting around only the stop", (t) => {
  const data = buildTimeline([
    event(0, { kind: "start" }), event(5, { caseId: "expr-1", step: "read" }),
    event(10, { caseId: "expr-1", step: "finish", message: "Outcome: fixed." }),
    event(12, { activity: "waiting" }), event(15, { caseId: "expr-2", step: "read" }),
    event(20, { caseId: "expr-2", step: "finish", message: "Outcome: error." }),
    event(25, { activity: "waiting" }), event(30, { activity: "waiting" }),
    event(35, { kind: "stop" }), event(40, { kind: "restart" }),
    event(45, { activity: "waiting" }), event(50, { kind: "reporting" }),
    event(52, { caseId: "expr-1", step: "finish", message: "Reporter started." }),
    event(54, { caseId: "expr-1", step: "finish", kind: "title" }),
    event(55, { caseId: "expr-2", step: "finish", message: "Reporter started." }),
    event(57, { caseId: "expr-2", step: "finish", kind: "title" }), event(60, { kind: "complete" }),
  ]);
  const bounds = ({ left, width }: { left: number; width: number }) => [left, left + width].map((n) => Math.round(n * 60 / 100));
  assert.deepEqual([...data.cases].map(([id, bars]) => [id, bars.map(bounds)]), [["expr-1", [[5, 10]]], ["expr-2", [[15, 20]]]]);
  assert.deepEqual(data.idle.map(bounds), [[12, 15], [25, 35], [40, 60]]);
  assert.equal(data.waiting, 18 * 60_000);
  assert.equal(data.gap, 5 * 60_000);
  const html = section(renderReportHtml(fixture(t)), "timeline");
  assert.match(html, /The night, step by step/);
  assert.equal((html.match(/<span class="lane">/g) ?? []).length, 7);
});

test("HTML and Markdown localize timestamps inside supervisor messages without altering logs", (t) => {
  const paths = fixturePaths(t);
  const supervisor = join(paths.nightDir, "supervisor.log");
  const journal = join(paths.nightDir, "events.jsonl");
  appendLine(supervisor, JSON.stringify({ at: stamp(15), message: `Will send SIGKILL at ${stamp(40)}.` }));
  appendLine(journal, JSON.stringify(event(41, { kind: "restart", message: `Process stopped at or after ${stamp(28)}.` })));
  const log = readFileSync(journal, "utf8");
  const supervisorLog = readFileSync(supervisor, "utf8");
  const data = readReportData(paths);
  for (const report of [renderReportHtml(data), renderReportMarkdown(data)]) {
    assert.ok(report.includes(`${time(15)} · Will send SIGKILL at ${time(40)}.`));
    assert.ok(report.includes(`${time(41)} · Process stopped at or after ${time(28)}.`));
    assert.ok(!report.includes(stamp(28)) && !report.includes(stamp(40)));
  }
  assert.equal(readFileSync(journal, "utf8"), log);
  assert.equal(readFileSync(supervisor, "utf8"), supervisorLog);
});

test("a night with no fixes, score, or culprit still has cold handovers and its timeline", (t) => {
  const data = fixture(t);
  const cold = [...data.cold, ...data.solved.map((row) => ({ ...row, outcome: "error" as const, pr: undefined, culprit: undefined }))];
  const html = renderReportHtml({ ...data, headline: "No bugs fixed, six still at large", solved: [], cold, actions: [], evidence: undefined,
    counts: { ...data.counts, fixed: 0, cold: cold.length, pullRequests: 0, disputes: 0 } });
  for (const id of ["needs", "score", "evidence"]) assert.equal(section(html, id), "");
  assert.equal((section(html, "timeline").match(/<span class="lane">/g) ?? []).length, 7);
  assert.equal((section(html, "cold").match(/<li id=/g) ?? []).length, cold.length);
});

test("the verified seal uses the report’s local date, clock and zone in both formats", (t) => {
  const data = fixture(t);
  const score = summarizeScore("fixture", [], { verified: true, sealedAt: new Date(2026, 11, 21, 15, 2).toISOString(), commitment: "a".repeat(64), beforeFirstEvent: true });
  const program = 'import { reportDateTime } from "./src/report-time.ts"; console.log(reportDateTime(process.argv[1]));';
  const stamp = execFileSync(process.execPath, ["--input-type=module", "-e", program, "2026-12-21T09:32:00Z"],
    { encoding: "utf8", env: { ...process.env, TZ: "Asia/Kolkata" } }).trim();
  assert.equal(stamp, "21 December 2026, 15:02 IST");
  for (const report of [renderReportHtml({ ...data, score }), renderReportMarkdown({ ...data, score })]) {
    assert.match(report, /published 21 December 2026, \d\d:\d\d [^;]+; opened after the night/);
  }
});
