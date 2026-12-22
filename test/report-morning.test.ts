import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import type { Outcome } from "../src/case-state.ts";
import { appendLine, writeJson } from "../src/durable.ts";
import { renderReportHtml } from "../src/report-html.ts";
import { renderReportMarkdown, renderReportMessage } from "../src/report-text.ts";
import { writeNightReport } from "../src/report.ts";
import type { ReportPatch } from "../src/report-patch.ts";
import type { RunEvent } from "../src/run-log.ts";
import { summarizeScore } from "../src/score-data.ts";

function fixture(t: TestContext) {
  const nightDir = mkdtempSync(join(process.cwd(), ".report-morning-"));
  t.after(() => rmSync(nightDir, { recursive: true, force: true }));
  const stateDir = join(nightDir, "state");
  let minute = 0;
  function event(fields: Partial<RunEvent>) {
    const at = new Date(Date.UTC(2026, 11, 22, 0, minute++)).toISOString();
    appendLine(join(nightDir, "events.jsonl"), JSON.stringify({ at, step: "night", activity: "work", message: "Fixture", ...fields }));
  }
  function add(number: number, outcome: Outcome, extra: Record<string, unknown> = {}, library = "go-github-4ef89c") {
    const id = `${library}-${number}`;
    const dir = join(stateDir, "cases", id);
    mkdirSync(dir, { recursive: true });
    writeJson(join(dir, "case.json"), { outcome, report: { number, title: `Case ${number}` }, ...extra });
    event({ caseId: id, step: "read" });
    return id;
  }
  event({ kind: "start" });
  return { paths: { nightDir, stateDir }, event, add };
}

const pr = (number: number, draft = false) => ({ number, state: "open", repo: "crew/go-github", draft });
const section = (html: string, id: string) => html.split(`aria-labelledby="${id}">`)[1]?.split("</section>")[0] ?? "";
const refusal = "The model provider refused this request.";
const checking = "6 passed SonarQube. 2 are still waiting for SonarQube.";

test("an ordinary morning tallies six fixes, two still waiting, and ten refusals; only real scores can compare", (t) => {
  const f = fixture(t);
  const fixed = Array.from({ length: 6 }, (_, i) => f.add(4720 + i, "fixed", { pr: pr(100 + i) }));
  const waiting = Array.from({ length: 2 }, (_, i) => f.add(4730 + i, "gate_unavailable", { verified: true, pr: pr(106 + i, true) }));
  const refused = Array.from({ length: 10 }, (_, i) => f.add(4740 + i, "error", { errorKind: "refused" }));
  f.event({ kind: "complete" });
  const data = writeNightReport(f.paths);
  const html = renderReportHtml(data);
  const md = renderReportMarkdown(data);
  const message = renderReportMessage(data);
  for (const output of [html, md, message]) {
    assert.match(output, /Six bugs fixed, two waiting for SonarQube/);
    assert.doesNotMatch(output, /Can['’]t compare|An error stopped work on this case\.|These fixes passed/);
  }
  for (const output of [md, message]) assert.match(output, /The model provider refused (?:this|the) request\./);
  assert.doesNotMatch(section(html, "cold"), /The model provider refused the request\./);
  assert.match(section(html, "needs"), /8 pull requests to review/);
  assert.ok(section(html, "cold").includes("10 reports without a fix"));
  assert.ok(md.includes(checking));
  const poster = section(html, "headline");
  const tallies = [...poster.matchAll(/<li><svg class="m (\w+)"[^>]*>.*?<b>(\d+)<\/b>/g)].map(([, name, n]) => [name, Number(n)]);
  assert.deepEqual(tallies, [["fixed", 6], ["waiting", 2], ["refusal", 10]]);
  assert.match(poster, /Bug reports<\/span>.*?<b>18<\/b>/);
  assert.match(md, /- Fixed: 6\n- Waiting for SonarQube: 2\n- Refused: 10\n- Bug reports: 18/);
  for (const [group, marker] of [["fixed", /class="y"/], ["waiting", /class="b"/]] as const) {
    const tile = poster.match(new RegExp(`<svg class="tile ${group}"[^>]*>(.*?)</svg>`))?.[1];
    assert.match(tile ?? "", marker);
  }
  assert.doesNotMatch(section(html, "cold"), /The model provider refused the request\./);
  assert.equal(message.split("\n")[2], `${waiting[0]}: Check SonarQube — https://github.com/crew/go-github/pull/106`);
  assert.ok(message.includes(`Refused (10): ${refused.join(", ")}. ${refusal}`));
  assert.ok(message.length < 1500);
  assert.doesNotMatch(message, /more cases? in the full report/);

  writeJson(join(f.paths.nightDir, "score.json"), summarizeScore("fixture", [
    { case: fixed[0]!, result: "matches", hint: false },
    { case: fixed[1]!, result: "cannot compare", hint: false },
  ]));
  const scored = writeNightReport(f.paths);
  const scoredHtml = renderReportHtml(scored);
  assert.match(scoredHtml, /Six bugs fixed, 12 still at large/);
  assert.match(renderReportMarkdown(scored), /Six bugs fixed, 12 still at large/);
  assert.match(renderReportMessage(scored), /^Six bugs fixed, 12 still at large/);
  assert.doesNotMatch(scoredHtml, /6 passed SonarQube/);
  assert.equal((section(scoredHtml, "headline").match(/class="tile nocmp"/g) ?? []).length, 1);
  assert.doesNotMatch(section(scoredHtml, "cold"), /The model provider refused the request\./);
});

test("ordinary outcome labels distinguish rejected fixes, local failures, sparse reports, and errors", (t) => {
  const f = fixture(t);
  f.add(1, "fixed", { pr: pr(1) });
  f.add(2, "fix_failed", { step: "gate", gateFailures: ["A finding"] });
  f.add(3, "fix_failed");
  f.add(4, "cannot_tell");
  f.add(5, "error");
  f.add(6, "reproduction_disputed");
  f.add(7, "not_reproduced");
  f.event({ kind: "complete" });
  const data = writeNightReport(f.paths);
  const html = renderReportHtml(data);
  assert.equal(data.headline, "One bug fixed, six still at large");
  assert.match(section(html, "needs"), /1 pull request to review/);
  assert.doesNotMatch(html, /Refused|Waiting for SonarQube|Can’t compare/);
  for (const label of ["Rejected by SonarQube", "Not fixed", "Too few details", "Error", "Disputed", "Couldn’t reproduce"]) {
    assert.ok(section(html, "headline").includes(`${label}</span>`));
    assert.ok(renderReportMarkdown(data).includes(`- ${label}: 1`));
    assert.ok(renderReportMessage(data).includes(`${label} (1):`));
  }
});

test("a crash recounts the saved resume and its outcome once, and distinguishes a kill while waiting", (t) => {
  const f = fixture(t);
  const id = f.add(4720, "fixed");
  f.event({ caseId: id, step: "history" });
  f.event({ kind: "restart" });
  f.event({ kind: "resume", caseId: id, step: "history", message: `Picked up ${id} again at history.` });
  appendLine(join(f.paths.nightDir, "supervisor.log"), JSON.stringify({ at: new Date(Date.UTC(2026, 11, 22, 0, 2, 30)).toISOString(),
    message: "The night was stopped with SIGKILL (planned crash test)." }));
  f.event({ caseId: id, step: "finish", message: "Outcome: gate_unavailable. Tokens: 0." });
  f.event({ activity: "waiting" });
  f.event({ kind: "sleep", activity: "waiting", sleepMs: 500 });
  f.event({ kind: "restart" });
  f.event({ kind: "complete" });
  const data = writeNightReport(f.paths);
  const oldCaseNote = `Killed while ${id} was at history. It carried on from there and finished: waiting for SonarQube.`;
  const oldWaitNote = "Killed while the crew was waiting. The crew started again.";
  const caseNote = `The kill came during ${id}, at the step “history”. The crew continued from that step, and the result was “waiting for SonarQube”.`;
  const waitNote = "The crew had no work at that time.";
  const html = renderReportHtml(data);
  assert.ok(section(html, "timeline").includes(caseNote));
  assert.ok(section(html, "timeline").includes(waitNote));
  assert.doesNotMatch(section(html, "timeline"), /Killed while/);
  for (const output of [renderReportMarkdown(data), renderReportMessage(data)]) {
    assert.equal(output.split(oldCaseNote).length, 2);
    assert.equal(output.split(oldWaitNote).length, 2);
  }
  for (const output of [html, renderReportMarkdown(data), renderReportMessage(data)]) {
    assert.doesNotMatch(output, /Picked up .* again at history/);
  }
});

test("refusal detail appears on refused rows only when providers are mixed", (t) => {
  const f = fixture(t);
  f.add(1, "error", { errorKind: "refused" });
  f.add(2, "error", { errorKind: "refused" });
  f.add(3, "error", { errorKind: "refused" });
  f.event({ kind: "complete" });
  const data = writeNightReport(f.paths);
  const ordinary = section(renderReportHtml(data), "cold");
  assert.equal((ordinary.match(/The model provider refused the request\./g) ?? []).length, 0);

  data.mixedModels = true;
  for (const [index, row] of data.cold.entries()) row.model = { provider: index % 2 ? "anthropic" : "chatgpt", model: "test-model" };
  const mixed = section(renderReportHtml(data), "cold");
  assert.equal((mixed.match(/The model provider (?:chatgpt|anthropic) refused the request\./g) ?? []).length, 3);
  assert.equal((mixed.match(/<b>Refused\.<\/b>/g) ?? []).length, 3);
});

test("inline code and patch marks are escaped and mark only words unique to added lines", (t) => {
  const f = fixture(t);
  const id = f.add(4720, "fixed", { pr: pr(1) });
  f.event({ kind: "complete" });
  const data = writeNightReport(f.paths);
  data.solved[0]!.title = "Use `in` and <b>";
  data.score = summarizeScore("fixture", [{ case: id, result: "wrong", hint: false, a: { kind: "fail" }, b: { kind: "pass" } }]);
  const makePatch = (sha: string, lines: ReportPatch["files"][number]["hunks"][number]["lines"]): ReportPatch => ({
    sha, added: lines.filter(({ kind }) => kind === "add").length, removed: lines.filter(({ kind }) => kind === "del").length,
    hiddenHunks: 0, omittedLines: 0, files: [{ path: "sample.go", hunks: [{ header: "@@ -1,2 +1,3 @@", lines }] }],
  });
  const crew = makePatch("a".repeat(40), [
    { kind: "ctx", text: 'const shared = "Team"' },
    { kind: "add", text: 'const crew = "Team"' },
    { kind: "add", text: 'const name = "EnterpriseTeam"' },
  ]);
  const maintainers = makePatch("b".repeat(40), [
    { kind: "ctx", text: 'const shared = "Team"' },
    { kind: "add", text: 'const maintainer = "Team"' },
    { kind: "add", text: 'const name = "BusinessTeam"' },
  ]);
  data.patches = { crew: { [id]: crew }, maintainers: { [id]: { ...maintainers, sha: "abcdef1" } } };
  const html = renderReportHtml(data);
  assert.match(html, /Use <code>in<\/code> and &lt;b&gt;/);
  assert.match(html, /<mark class="bad">&quot;EnterpriseTeam&quot;<\/mark>/);
  assert.match(html, /<mark class="good">&quot;BusinessTeam&quot;<\/mark>/);
  assert.doesNotMatch(html, /<mark class="(?:bad|good)">&quot;Team&quot;/);
});

test("long ids have a shared desktop track, mobile breaks, and the message keeps whole links", (t) => {
  const f = fixture(t);
  const lib = "go-github-long-library-id";
  const ids = Array.from({ length: 25 }, (_, i) => f.add(1234567890123400 + i, "fixed", { pr: pr(500 + i) }, lib));
  f.event({ kind: "complete" });
  const data = writeNightReport(f.paths);
  const html = renderReportHtml(data);
  assert.match(html, /\.sheet\{overflow-x:auto/);
  assert.match(html, /\.plot\{position:relative;min-width:760px/);
  assert.match(html, /\.cid\{font:13px var\(--mono\);color:var\(--mut\);overflow-wrap:anywhere/);
  for (const id of ids) assert.ok(html.includes(`<span class="cid"><bdi>${id}</bdi> · `));
  const message = renderReportMessage(data);
  assert.ok(message.length < 1500);
  const links = [...message.matchAll(/ — (.+)$/gm)].map(([, url]) => url);
  assert.ok(links.length > 0 && links.length < 25);
  assert.deepEqual(links, Array.from({ length: links.length }, (_, i) => `https://github.com/crew/go-github/pull/${500 + i}`));
  assert.ok(message.includes(`And ${25 - links.length} more cases in the full report.`));
});
