import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { writeJson, appendLine } from "../src/durable.ts";
import { readReportData } from "../src/report-data.ts";
import { renderReportHtml } from "../src/report-html.ts";
import type { ReportPatch } from "../src/report-patch.ts";
import { summarizeScore } from "../src/score-data.ts";

const origin = Date.UTC(2026, 11, 21, 23);
const at = (seconds: number) => new Date(origin + seconds * 1_000).toISOString();

function setup(t: TestContext, count: number, backlog?: "before-last" | "after-last") {
  const root = mkdtempSync(join(tmpdir(), "casefile-replay-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = { nightDir: join(root, "night"), stateDir: join(root, "state") };
  mkdirSync(paths.nightDir, { recursive: true });
  const events: import("../src/run-log.ts").RunEvent[] = [{ at: at(0), kind: "start", step: "night", activity: "work", message: "Night started." }];
  const ids: string[] = [];
  for (let index = 1; index <= count; index++) {
    const id = `long-library-name-${index}`;
    ids.push(id);
    mkdirSync(join(paths.stateDir, "cases", id), { recursive: true });
    const closedPull = index === 1 || index > 8;
    const outcome = index === 3 ? "cannot_tell" : index === 4 || index === 9 ? "error" : index === 5 ? "not_reproduced"
      : index === 6 ? "reproduction_disputed" : index === 7 ? "fix_failed" : index === 8 ? "gate_unavailable" : "fixed";
    const reason = index === 3 ? "The report does not show the actual output." : index === 4 ? "The provider refused this request."
      : index === 5 ? "The crew could not reproduce the bug." : index === 6 ? "The test checked a different bug."
        : index === 7 ? "The candidate failed existing tests." : index === 8 ? "SonarQube did not answer." : "A saved reason.";
    writeJson(join(paths.stateDir, "cases", id, "case.json"), {
      outcome, reason, report: { title: index === count ? "Long title ".repeat(100) : `Case ${index}` },
      ...(closedPull ? { pr: { repo: "crew/library", number: index, state: "closed" } } : {}),
      ...(index === 1 ? { accepted: true, verified: true, gatePassed: true, reproChecked: true, repro: { source: "package repro", output: "" } } : {}),
      ...(index === 3 ? { reading: { reason } } : {}),
      ...(index === 4 ? { errorKind: "refused" } : {}),
    });
    const start = index * 3;
    if (backlog === "before-last" && index === count) events.push({ at: at(start - 1), step: "night", activity: "waiting", message: "Waiting for new reports." });
    events.push({ at: at(start), caseId: id, step: "read", activity: "work", message: "Started." });
    events.push({ at: at(start + 1), caseId: id, step: "finish", activity: "work", message: `Outcome: ${outcome}.` });
  }
  if (backlog === "after-last") events.push({ at: at(count * 3 + 2), step: "night", activity: "waiting", message: "Waiting for new reports." });
  events.push({ at: at(count * 3 + (backlog === "after-last" ? 4 : 2)), kind: "complete", step: "night", activity: "work", message: "Night complete." });
  for (const event of events) appendLine(join(paths.nightDir, "events.jsonl"), JSON.stringify(event));
  return { paths, ids };
}

function section(html: string, id: string): string {
  return html.split(`aria-labelledby="${id}">`)[1]?.split("</section>")[0] ?? "";
}

const patch = (sha: string, name: string): ReportPatch => ({
  sha, added: 1, removed: 1, hiddenHunks: 0, omittedLines: 0,
  files: [{ path: "bug.go", hunks: [{ header: "@@ -1,2 +1,2 @@", lines: [
    { kind: "del", text: 'return "oldName"' }, { kind: "add", text: `return "${name}"` },
  ] }] }],
});

function assertLayoutRules(html: string): void {
  const body = html.slice(html.indexOf("<body>"));
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  const classes = [...body.matchAll(/\bclass="([^"]*)"/gu)].flatMap(([, value]) => value!.split(/\s+/u))
    .filter((value) => /^layout-\d+$/u.test(value));
  for (const name of classes) assert.ok(style.includes(`.${name}{`), `${name} must be in the hashed stylesheet`);
}

test("the poster replays outcomes, every PR stays closed, score and fixes remain reviewable", (t) => {
  const f = setup(t, 60);
  appendLine(join(f.paths.nightDir, "supervisor.log"), JSON.stringify({ at: at(40), message: "The night was stopped with SIGKILL." }));
  appendLine(join(f.paths.nightDir, "supervisor.log"), JSON.stringify({ at: at(44), message: "Started again (restart 1)." }));
  writeJson(join(f.paths.stateDir, "cases", f.ids[0]!, "fix-patch.json"), patch("a".repeat(40), "crewOnly"));
  writeJson(join(f.paths.nightDir, "maintainer-fixes.json"), { [f.ids[0]!]: patch("abcdef1", "maintainerOnly") });
  const data = readReportData(f.paths);
  data.score = summarizeScore("fixture", [{ case: f.ids[0]!, result: "wrong", hint: true, a: { kind: "fail" }, b: { kind: "pass" } }]);
  const unopened = renderReportHtml(data);
  assert.doesNotMatch(unopened, /Did the report give the answer away\?|Hint: (?:Yes|No)|Reports with a hint/);
  data.hints = new Set([f.ids[0]!]);
  data.score.sealed = { sealedAt: at(50), commitment: "b".repeat(64), verified: true, beforeFirstEvent: false };
  const html = renderReportHtml(data);
  assertLayoutRules(html);
  assert.match(html, /60 bug reports, one tile each/);
  assert.match(html, /class="poster replay-ready"/);
  assert.match(html, /Replay the night/);
  assert.match(html, /:has\(#replay:checked\)/);
  assert.match(html, /class="kill layout-\d+"/);
  const css = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  const tileRules = new Map([...css.matchAll(/\.(layout-\d+)\{([^}]*)\}/gu)].map(([, name, rule]) => [name!, rule!]));
  const tiles = [...html.matchAll(/<li class="(layout-\d+)" title="[^"]*"><a href="#([^"]+)"/gu)];
  const valuesByCase = tiles.map(([, name, id]) => {
    const done = /--done:([0-9.]+)s/u.exec(tileRules.get(name!) ?? "")?.[1];
    assert.ok(done, `${id} needs a replay completion time`);
    return { id: id!, value: Number(done) };
  });
  assert.equal(valuesByCase.length, data.counts.total);
  const inFinishOrder = [...valuesByCase].sort((a, b) => Number(a.id.match(/-(\d+)$/u)?.[1]) - Number(b.id.match(/-(\d+)$/u)?.[1]));
  assert.deepEqual(inFinishOrder.map(({ value }) => value), [...inFinishOrder.map(({ value }) => value)].sort((a, b) => a - b));
  const notchClass = /<i class="notch (layout-\d+)"/u.exec(html)?.[1];
  assert.ok(notchClass);
  const notchLeft = Number(/left:([0-9.]+)%/u.exec(tileRules.get(notchClass) ?? "")?.[1]);
  assert.ok(notchLeft > 0);
  assert.match(html, /53 pull requests to review/);
  assert.doesNotMatch(html, /<details[^>]* open>/);
  assert.match(html, new RegExp(`<details><summary>[\\s\\S]*?<\\/summary><div class="dossier" id="${f.ids[0]}">`));
  assert.match(html, /Every check passed\. This fix is still wrong\./);
  assert.match(html, /The marks show names that only one side uses\./);
  assert.match(html, /<mark class="bad">&quot;crewOnly&quot;<\/mark>/);
  assert.match(html, /<mark class="good">&quot;maintainerOnly&quot;<\/mark>/);
  assert.match(html, /The night, step by step/);
  assert.equal((html.match(/<span class="lane">/g) ?? []).length, 7);
  assert.doesNotMatch(html, /class="wait layout-/);
  assert.match(html, /Did the report give the answer away\?/);
  assert.match(html, /Seal time not before the first event/);
  assert.match(html, /class="nofix"[\s\S]*The crew declined 1[\s\S]*The model provider refused 1[\s\S]*Couldn’t reproduce[\s\S]*Disputed[\s\S]*Fixes without a pull request/);
  assert.match(html, /Supervisor log and usage/);
  assert.doesNotMatch(html, /<script\b|\sstyle=/i);
});

test("a missing journal leaves a safe final poster and no invented timeline", (t) => {
  const root = mkdtempSync(join(tmpdir(), "casefile-no-journal-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = { nightDir: join(root, "night"), stateDir: join(root, "state") };
  mkdirSync(paths.nightDir, { recursive: true });
  mkdirSync(paths.stateDir, { recursive: true });
  const html = renderReportHtml(readReportData(paths));
  assert.match(html, /Night records missing/);
  assert.match(html, /Replay the night/);
  assert.doesNotMatch(html, /class="poster replay-ready"|id="timeline"|Invalid Date/);
  assert.match(html, /There are no saved records for this night/);
});

test("an unscored report keeps crew shapes and a fix without a pull request", (t) => {
  const f = setup(t, 2);
  const data = readReportData(f.paths);
  const html = renderReportHtml(data);
  assert.match(html, /class="tile fixed"/);
  assertLayoutRules(html);
  assert.match(html, /Fixes without a pull request/);
  assert.match(html, /class="sc">Fixed<\/span>/);
  assert.doesNotMatch(html, /id="score"|Did the report give the answer away\?/);
});

test("a late kill label stays inside the line and shows no restart detail", (t) => {
  const f = setup(t, 1);
  const data = readReportData(f.paths);
  const start = data.stepTimes!.nightStart!;
  const end = data.stepTimes!.nightEnd!;
  data.stepTimes!.crash = { at: start + (end - start) * 0.9, recoverySeconds: 12 };
  const html = renderReportHtml(data);
  assert.match(html, /<span class="cut late layout-\d+"><b>\d{2}:\d{2} SIGKILL<\/b><\/span>/);
  assert.match(html, /\.cut\.late b\{left:auto;right:0\}/);
  assert.doesNotMatch(html.match(/<span class="cut late[^<]*>[\s\S]*?<\/span>/)?.[0] ?? "", /Back in|Restart time/);
});

test("timeline marks choose 15 or 30 minute steps and keep labels apart", (t) => {
  const ticks = (idleMinutes: number) => {
    const f = setup(t, 1, "after-last");
    const data = readReportData(f.paths);
    const start = origin;
    data.stepTimes = { ...data.stepTimes!, nightStart: start, nightEnd: start + 240 * 60_000, lastCaseEnd: start + idleMinutes * 60_000 };
    data.timeline.finalBacklog = { range: "saved", restarted: false };
    const html = renderReportHtml(data);
    const axis = section(html, "timeline").match(/<div class="axis">([\s\S]*?)<\/div>/)?.[1] ?? "";
    const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
    const rules = new Map([...style.matchAll(/\.(layout-\d+)\{([^}]*)\}/gu)].map(([, name, rule]) => [name!, rule!]));
    return [...axis.matchAll(/<span class="tick(?: (last|layout-\d+))?"[^>]*>(\d{2}:\d{2})<\/span>/gu)].map(([, name, label]) => {
      const left = name === "last" ? 100 : Number(/left:([0-9.]+)%/u.exec(rules.get(name!) ?? "")?.[1]);
      return { label, left };
    });
  };
  const quarterHours = ticks(60);
  const halfHours = ticks(150);
  assert.equal(quarterHours.length, 4);
  assert.equal(halfHours.length, 5);
  for (const marks of [quarterHours, halfHours]) {
    assert.ok(marks.slice(1).every((mark, index) => mark.left - marks[index]!.left >= 6));
  }
});

test("only a final backlog wait makes the hatched tail", (t) => {
  const before = setup(t, 2, "before-last");
  const beforeData = readReportData(before.paths);
  assert.ok(beforeData.timeline.waiting > 0);
  assert.equal(beforeData.timeline.finalBacklog, undefined);
  assert.doesNotMatch(renderReportHtml(beforeData), /class="wait layout-\d+"/);

  const after = setup(t, 1, "after-last");
  const afterData = readReportData(after.paths);
  assert.ok(afterData.timeline.finalBacklog);
  assert.match(renderReportHtml(afterData), /class="wait layout-\d+"/);
});

test("poster and timeline use the host clock outside IST", (t) => {
  const f = setup(t, 1);
  const previous = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  try {
    const html = renderReportHtml(readReportData(f.paths));
    assert.match(html, /<span class="strip"><i>15:00<\/i>/);
    assert.match(html, /15:00 to 15:00, local time/);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

