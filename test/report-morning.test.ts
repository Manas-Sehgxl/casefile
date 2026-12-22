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
    assert.match(output, /10 (cases )?still at large/);
    assert.ok(output.includes(refusal));
    assert.doesNotMatch(output, /Can['’]t compare|An error stopped work on this case\.|These fixes passed/);
  }
  assert.ok(section(html, "needs").includes(checking));
  assert.ok(md.includes(checking));
  const poster = section(html, "headline");
  const tallies = [...poster.matchAll(/<li class="tally-(\w+)">.*?<b>(\d+)<\/b>/g)].map(([, name, n]) => [name, Number(n)]);
  assert.deepEqual(tallies, [["fixed", 6], ["waiting", 2], ["refusal", 10]]);
  assert.match(poster, /Bug reports<\/span>.*?<b>18<\/b>/);
  assert.match(md, /- Fixed: 6\n- Waiting for SonarQube: 2\n- Refused: 10\n- Bug reports: 18/);
  for (const [group, marker] of [["fixed", /class="y"/], ["waiting", /class="b"/]] as const) {
    const tile = poster.match(new RegExp(`<svg class="tile ${group}"[^>]*>(.*?)</svg>`))?.[1];
    assert.match(tile ?? "", marker);
  }
  assert.match(section(html, "timeline"), /class="short">Refused<\/span>/);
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
  assert.match(section(scoredHtml, "timeline"), /class="short">Refused<\/span>/);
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
  assert.match(section(html, "needs"), /These fixes passed the crew&#39;s checks/);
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
  const caseNote = `Killed while ${id} was at history. It carried on from there and finished: waiting for SonarQube.`;
  const waitNote = "Killed while the crew was waiting. The crew started again.";
  const html = renderReportHtml(data);
  assert.ok(section(html, "timeline").includes(caseNote));
  for (const output of [html, renderReportMarkdown(data), renderReportMessage(data)]) {
    assert.equal(output.split(caseNote).length, 2);
    assert.equal(output.split(waitNote).length, 2);
    assert.doesNotMatch(output, /Picked up .* again at history/);
  }
});

test("long ids have a shared desktop track, mobile breaks, and the message keeps whole links", (t) => {
  const f = fixture(t);
  const lib = "go-github-long-library-id";
  const ids = Array.from({ length: 25 }, (_, i) => f.add(1234567890123400 + i, "fixed", { pr: pr(500 + i) }, lib));
  f.event({ kind: "complete" });
  const data = writeNightReport(f.paths);
  const html = renderReportHtml(data);
  assert.ok(html.includes(`--case-id-width:${ids[0]!.length * 8 + 8}px`));
  assert.match(html, /\.case-list summary\{display:grid;grid-template-columns:22px var\(--case-id-width\) minmax\(0,1fr\) 170px 170px/);
  assert.match(html, /\.timeline li\{display:grid;grid-template-columns:var\(--id-col\) minmax\(0,1fr\) var\(--status-col\)/);
  assert.match(html, /\.cid\{[^}]*white-space:nowrap;overflow-wrap:normal/);
  assert.match(html, /@media\(max-width:560px\)\{[^}]*}[\s\S]*?\.cid,th\.cid\{white-space:normal\}/);
  for (const id of ids) assert.ok(html.includes(`<span class="cid"><bdi>${id}</bdi></span>`));
  const message = renderReportMessage(data);
  assert.ok(message.length < 1500);
  const links = [...message.matchAll(/ — (.+)$/gm)].map(([, url]) => url);
  assert.ok(links.length > 0 && links.length < 25);
  assert.deepEqual(links, Array.from({ length: links.length }, (_, i) => `https://github.com/crew/go-github/pull/${500 + i}`));
  assert.ok(message.includes(`And ${25 - links.length} more cases in the full report.`));
});
