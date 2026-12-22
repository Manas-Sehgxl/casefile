import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appendLine, writeJson } from "../src/durable.ts";
import { buildSbar } from "../src/report-sbar.ts";
import { renderReportMessage } from "../src/report-text.ts";
import { writeNightReport } from "../src/report.ts";
import type { RunEvent } from "../src/run-log.ts";
import { summarizeScore } from "../src/score-data.ts";
import type { ScoreCase } from "../src/score-data.ts";

const scores: ScoreCase[] = [
  { case: "expr-7", hint: false, result: "matches" },
  { case: "expr-8", hint: false, result: "fixes the report, differs from the maintainers" },
  { case: "expr-9", hint: false, result: "wrong", b: { kind: "fail" } },
  { case: "expr-10", hint: false, result: "cannot compare", reason: "The maintainer test failed to build." },
  ...[12, 13, 14].map((number): ScoreCase => ({ case: `expr-${number}`, hint: false, result: "no fix" })),
];
const results = [
  "Review and merge if it fits.",
  "Review it. The maintainers' own test asks for more than the report did.",
  "Check that the crew understood the bug before merging. Its test fails on the maintainers' fix.",
  "Review by hand. The maintainers' test does not build on this version.",
  "Review the pull request.",
  "Open the draft and resolve the SonarQube finding it names.",
  "Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).",
  "Ask the reporter for what is missing: the report does not show the actual output.",
];

const fixed = (number: number) => ({ outcome: "fixed", pr: { repo: "crew/library", number, state: "open", draft: true },
  step: "finish", accepted: true, verified: true, gatePassed: true, repro: { source: "package repro", output: "" } });
const hostile = "<img> [link](bad)\n# heading @everyone\u202E";
const sha = "abcdef0" + "1".repeat(33);
const finding = "duplicated lines 4.4% (limit 3%), github/github-iterators.go 289-315";

test("SBAR summarizes all eight outcomes from saved facts in all three reports", (t) => {
  const nightDir = mkdtempSync(join(tmpdir(), "casefile-sbar-"));
  t.after(() => rmSync(nightDir, { recursive: true, force: true }));
  const stateDir = join(nightDir, "state");
  const journal = join(nightDir, "events.jsonl");
  const entries: Record<string, unknown>[] = [
    { ...fixed(7), reading: { expected: hostile, actual: "a crash" },
      history: { kind: "culprit", sha, subject: "Change parser behavior", authorDate: "2025-01-02T00:00:00Z" } },
    fixed(8), { ...fixed(9), reading: { expected: "One result.", actual: "Two results!" } }, fixed(10), fixed(11),
    { outcome: "fix_failed", step: "gate",
      pr: { repo: "crew/library", number: 12, state: "open", draft: true },
      history: { kind: "always_broken", oldestBad: { tag: "v1.0.0", sha } }, target: { headSha: "1".repeat(40) } },
    { outcome: "error", step: "reproduce", errorKind: "refused" },
    { outcome: "cannot_tell", step: "read", reading: { reason: "The report does not show the actual output.", expected: "Not stated.", actual: '“The report only says it failed.”' }, reason: "Do not replace the Reader’s reason" },
  ];
  function event(caseId: string, step: RunEvent["step"], message: string) {
    appendLine(journal, JSON.stringify({ at: new Date(0).toISOString(), caseId, step, activity: "work", message }));
  }
  entries.forEach((entry, i) => {
    const number = i + 7;
    const id = `expr-${number}`;
    const dir = join(stateDir, "cases", id);
    mkdirSync(dir, { recursive: true });
    writeJson(join(dir, "case.json"), { ...entry, report: { number, title: `Report ${number}` } });
    event(id, "read", "Started.");
  });
  for (const attempt of [1, 2, 2, 3]) {
    event("expr-7", "gate", attempt === 3 ? "Attempt 3: passed." : `Attempt ${attempt}: failed. Gate failed: New findings.`);
  }
  event("expr-9", "gate", "Attempt 1: passed.");
  event("expr-12", "verify", "Attempt 3: passed.");
  event("expr-12", "challenge", "same_bug");
  for (const attempt of [1, 2, 2, 3]) event("expr-12", "gate", `Attempt ${attempt}: failed.`);
  const paths = { nightDir, stateDir };
  const unscored = writeNightReport(paths);
  const legacy = buildSbar(unscored.cold[0]!);
  assert.equal(legacy.situation, "Not fixed. SonarQube rejected the fix three times. The draft pull request stays open.");
  assert.match(legacy.assessment, /The SonarQube gate failed after three attempts\.$/);
  assert.match(readFileSync(join(nightDir, "report-message.txt"), "utf8"), /\nexpr-12 recommendation: Open the draft and resolve the SonarQube finding it names\.\n/);
  assert.match(renderReportMessage({ ...unscored, cold: [] }), /\nexpr-7 recommendation: Review the pull request\.\n/);
  event("expr-12", "gate", "Attempt 1: failed. Gate failed: Earlier finding.");
  event("expr-12", "gate", `Attempt 3: failed. Gate failed: ${finding}`);
  const score = summarizeScore("fixture", scores);
  writeJson(join(nightDir, "score.json"), score);
  const data = writeNightReport(paths);
  const rows = [...data.solved, ...data.cold];
  const handovers = rows.map((row) => buildSbar(row, data.score?.cases.find((entry) => entry.case === row.id)));
  assert.deepEqual(handovers.map(({ recommendation }) => recommendation), results);
  assert.doesNotMatch(handovers.map(({ assessment, recommendation }) => `${assessment} ${recommendation}`).join(" "), /;/);
  const [matched, partial, wrong, unavailable, unscoredFix, rejected, refused, declined] = handovers;
  assert.equal(matched?.situation, "Fixed. Pull request #7 is ready for review.");
  assert.match(matched!.background, /abcdef0.*Change parser behavior.*2 January 2025/);
  assert.match(matched!.assessment, /failed 3 of 3.*passed 3 of 3.*project’s tests and go vet.*Skeptic confirmed.*gate passed after three attempts.*matches the maintainers/);
  assert.match(partial!.assessment, /maintainers’ test asks for more/);
  assert.match(wrong!.background, /^The report expected “One result\.” Instead, it observed “Two results!” The history search/);
  assert.match(wrong!.assessment, /The SonarQube gate passed after one attempt\. The fix did not match .*crew’s test fails on the maintainers’ fix/);
  assert.match(unavailable!.assessment, /could not compare/);
  assert.doesNotMatch(unscoredFix!.assessment, /scorer|maintainers/);
  assert.equal(rejected!.situation, "Not fixed. SonarQube rejected the fix three times. The draft pull request stays open.");
  assert.match(rejected!.background, /broken in every release the crew could test/);
  assert.ok(rejected?.assessment.includes(`project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate failed after three attempts: ${finding}. The scorer found no fix to compare.`));
  assert.doesNotMatch(rejected!.assessment, /Earlier finding/);
  assert.equal(refused!.situation, "The model provider refused this request.");
  assert.match(refused!.background, /not reached/);
  assert.equal(refused!.assessment, "No test was written. The case stopped at Reproduce.");
  assert.equal(declined!.situation, "Declined: the report did not give enough to reproduce.");
  assert.equal(declined!.assessment, "No test was written. The case stopped at Read.");
  assert.equal(buildSbar({ ...rows[7]!, readerReason: "A minimal example would help." }).recommendation,
    "Ask the reporter for what is missing: A minimal example would help.");
  assert.match(buildSbar({ ...rows[0]!, expected: "one result", actual: "Two results?" }).background,
    /^The report expected “one result” but observed “Two results\?” History/);

  const html = readFileSync(join(nightDir, "report.html"), "utf8");
  const markdown = readFileSync(join(nightDir, "report.md"), "utf8");
  assert.equal((html.match(/<dl class="brief">/g) ?? []).length, 6);
  for (const label of ["Situation", "Background", "Assessment", "Recommendation"]) {
    assert.equal(markdown.split(`- **${label}:** `).length - 1, 8);
  }
  assert.match(html, /<dt>Expected<\/dt><dd>&lt;img&gt;/);
  assert.match(html, /&lt;img&gt;/);
  assert.match(markdown, /- \*\*Background:\*\* The report expected “&lt;img&gt; \\\[link\\\]\(bad\) # heading `@everyone`”/);
  assert.match(markdown, /The report did not say what should happen\. It observed “The report only says it failed\.”/);
  assert.doesNotMatch(`${html} ${markdown}`, /“Not stated|““The report only says/);
  assert.match(buildSbar({ ...rows[0]!, expected: '"one result"', actual: "‘two results’" }).background,
    /^The report expected "one result" but observed ‘two results’\. History/);
  assert.match(buildSbar({ ...rows[0]!, expected: undefined, actual: "a crash" }).background,
    /^The report did not say what should happen\. It observed “a crash”\./);
  assert.doesNotMatch(markdown, /<img>|\u202E/);
  const message = readFileSync(join(nightDir, "report-message.txt"), "utf8");
  const priority = [9, 12, 8, 10, 7];
  assert.ok(message.includes(`\nexpr-9 recommendation: ${results[2]}\n`));
  assert.equal((message.match(/ recommendation: /g) ?? []).length, 1);
  const recommendations = new Map(rows.map((row, i) => [row.id, handovers[i]!.recommendation]));
  for (const [i, number] of priority.entries()) {
    const selected = `expr-${number}`;
    const removed = new Set(priority.slice(0, i).map((n) => `expr-${n}`));
    const keep = ({ id }: { id: string }) => !removed.has(id);
    const preview = renderReportMessage({ ...data, solved: data.solved.filter(keep), cold: data.cold.filter(keep), actions: data.actions.filter(keep) });
    assert.ok(preview.includes(`\n${selected} recommendation: ${recommendations.get(selected)}\n`), preview);
  }
});
