import type { Step } from "./case-state.ts";
import { refusalStatus, safeText } from "./report-cases.ts";
import type { ReportCase } from "./report-cases.ts";
import type { CrewResult } from "./report-outcomes.ts";
import type { ScoreCase, ScoreResult } from "./score-data.ts";

export interface Sbar {
  situation: string;
  background: string;
  assessment: string;
  recommendation: string;
}

const steps: Record<Step, string> = { read: "Read", reproduce: "Reproduce", challenge: "Challenge", history: "History",
  fix: "Fix", verify: "Verify", gate: "SonarQube", finish: "Finish" };
const counts = ["zero", "one", "two", "three"];
const count = (n: number) => counts[n] ?? String(n);
const labels = { situation: "Situation", background: "Background", assessment: "Assessment", recommendation: "Recommendation" } as const;

function endsSentence(text: string): boolean { return /[.!?…][”’"']?$/u.test(text); }
function sentence(text: string): string { return endsSentence(text) ? text : `${text}.`; }

function stepLabel(step?: Step): string | undefined {
  return step && Object.hasOwn(steps, step) ? steps[step] : undefined;
}

export function gateRejected(row: Pick<CrewResult, "outcome" | "checks" | "step">): boolean {
  return row.outcome === "fix_failed" && row.checks?.gate?.result === "failed" &&
    (row.step === "gate" || row.step === "finish" || row.checks.gate.attempts === 3);
}

function situation(row: ReportCase): string {
  if (row.refused) return refusalStatus;
  if (row.outcome === "cannot_tell") return "Declined: the report did not give enough to reproduce.";
  if (row.outcome === "fixed") return row.pr?.open
    ? `Fixed. Pull request${row.pr.number ? ` #${row.pr.number}` : ""} is ready for review.` : "Fixed. The fix passed SonarQube’s checks.";
  if (gateRejected(row)) {
    const gate = row.checks?.gate;
    const when = gate?.rechecked ? " on recheck" : gate?.attempts === 1 ? " once" : gate?.attempts ? ` ${count(gate.attempts)} times` : "";
    const draft = row.pr?.open && row.pr.draft ? " The draft pull request stays open." : "";
    return `Not fixed. SonarQube rejected the fix${when}.${draft}`;
  }
  return row.status;
}

function history(row: ReportCase): string {
  if (row.culprit) {
    const { sha, subject, date } = row.culprit;
    return `History points to commit ${sha.slice(0, 7)}${subject ? ` (“${subject}”)` : ""}${date ? ` from ${date}` : ""}.`;
  }
  if (row.historyKind === "always_broken") return "The feature was broken in every release the crew could test.";
  return row.historyStatus || (row.historyStarted ? "The history search did not record a result." : "The history search was not reached.");
}

function quoted(value: string): string {
  return /^[“"‘'][\s\S]+[”"’'][.!?…]?$/u.test(value) ? value : `“${value}”`;
}

function background(row: ReportCase): string {
  const title = row.plainTitle || row.title;
  const expected = row.expected?.trim();
  const actual = row.actual?.trim();
  const report = title ? sentence(`Report: ${quoted(title)}`) : "The report summary was not recorded.";
  if (!expected || /^[“"‘']?not stated[.”"’']*$/iu.test(expected)) {
    const observed = actual ? sentence(`It observed ${quoted(actual)}`) : report;
    return `The report did not say what should happen. ${observed} ${history(row)}`;
  }
  const expectation = `The report expected ${quoted(expected)}`;
  if (!actual) return `${report} ${sentence(expectation)} ${history(row)}`;
  const join = endsSentence(expected) ? " Instead, it observed" : " but observed";
  return `${sentence(`${expectation}${join} ${quoted(actual)}`)} ${history(row)}`;
}

const scoreFacts: Record<ScoreResult, string> = {
  matches: "The fix matches the maintainers’ fix",
  "fixes the report, differs from the maintainers": "The fix covers the reported bug, but the maintainers’ test asks for more",
  wrong: "The fix did not match the maintainers’ fix",
  "cannot compare": "The scorer could not compare the fixes",
  "no fix": "The scorer found no fix to compare",
  "right to decline": "The scorer agreed that the report should be declined",
  "should have declined": "The scorer found that the report should have been declined",
};

function scoreAssessment(score: ScoreCase): string {
  const fact = scoreFacts[score.result];
  if (score.result === "wrong" && score.b?.kind === "fail") return `${fact}: the crew’s test fails on the maintainers’ fix`;
  if (score.result === "wrong" && score.a?.kind === "fail") return `${fact}: the maintainers’ tests fail on the crew’s fix`;
  return fact;
}

function testAssessment(row: ReportCase): string {
  const checks = row.checks;
  const test = row.failure?.test ? `The reproduction test “${row.failure.test}”` : "The reproduction test";
  const before = checks?.reproduced ? `${test} failed 3 of 3 times before any fix.` : "";
  const start = before ? `${before} ` : "";
  switch (checks?.local) {
    case "passed": return `${start}It passed 3 of 3 times with the fix. The project’s tests and go vet found no new failures`;
    case "test failures": return `${start}It passed with the candidate. Go vet found nothing new. The project’s tests found new failures`;
    case "vet findings": return `${start}It passed with the candidate, but go vet found new issues before the full suite ran`;
    case "reproduction failed": return `${start}It did not pass reliably with the candidate`;
    case "incomplete": return `${start}Local verification did not complete`;
    default: return before || (checks?.reproductionChecked ? "The reproduction checks did not confirm the reported bug" : "");
  }
}

function gateAssessment(gate: NonNullable<ReportCase["checks"]>["gate"]): string {
  if (!gate) return "";
  const attempts = gate.attempts ? ` after ${count(gate.attempts)} ${gate.attempts === 1 ? "attempt" : "attempts"}` : " (attempt count not recorded)";
  const stage = gate.rechecked ? ` on recheck${attempts}` : attempts;
  const finding = gate.result === "failed" && gate.lastFailure ? safeText(gate.lastFailure).replace(/\s+/gu, " ").trim() : "";
  if (gate.result === "unavailable") return `SonarQube did not return a verdict${stage}`;
  return `The SonarQube gate ${gate.result}${stage}${finding ? `: ${finding}` : ""}`;
}

function reviewAssessment(row: ReportCase): string {
  switch (row.checks?.skeptic) {
    case "same_bug": return "The Skeptic confirmed that the test matched the report";
    case "different_bug": return "The Skeptic found that the test checked a different bug";
    case "unsure": return "The Skeptic was unsure that the test matched the report";
    default: return row.dispute ? "The Skeptic did not confirm that the test matched the report" : "";
  }
}

function noTest(row: ReportCase): boolean {
  return !!(row.refused || row.outcome === "cannot_tell") && !row.source && !row.failure && !row.checks?.reproduced;
}

function assessment(row: ReportCase, score?: ScoreCase): string {
  if (noTest(row)) {
    const stopped = `No test was written. The case stopped at ${stepLabel(row.step) ?? "an unrecorded step"}.`;
    return score?.result === "right to decline" ? `${stopped} ${sentence(scoreAssessment(score))}` : stopped;
  }
  const scored = score && (score.result !== "no fix" || row.hadFix || row.checks?.local) ? scoreAssessment(score) : "";
  return [testAssessment(row), reviewAssessment(row), gateAssessment(row.checks?.gate), row.lateGate ? "SonarQube answered late" : "", scored]
    .filter(Boolean).map(sentence).join(" ") || "No completed checks were recorded.";
}

function scoredRecommendation(score: ScoreCase): string | undefined {
  switch (score.result) {
    case "wrong": return score.b && score.b.kind !== "fail" ? "Check that the crew understood the bug before merging."
      : "Check that the crew understood the bug before merging. Its test fails on the maintainers' fix.";
    case "fixes the report, differs from the maintainers": return "Review it. The maintainers' own test asks for more than the report did.";
    case "matches": return "Review and merge if it fits.";
    case "cannot compare": return score.reason && !/build|compil/iu.test(score.reason)
      ? "Review by hand. The score could not compare the fixes."
      : "Review by hand. The maintainers' test does not build on this version.";
  }
}

function recommendation(row: ReportCase, score?: ScoreCase): string {
  if (score && (row.outcome === "fixed" || row.outcome === "fix_unchecked")) {
    const action = scoredRecommendation(score);
    if (action) return action;
  }
  if (row.outcome === "fixed") return "Review the pull request.";
  if (row.outcome === "fix_unchecked") return "Run the SonarQube gate before merging.";
  if (gateRejected(row) && row.pr?.open && row.pr.draft) return "Open the draft and resolve the SonarQube finding it names.";
  if (gateRejected(row)) return "Resolve the SonarQube finding before trying another fix.";
  if (row.refused) return "Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).";
  if (row.outcome === "cannot_tell") {
    const missing = safeText(row.readerReason ?? row.reason ?? "").replace(/\s+/gu, " ").trim();
    return sentence(missing ? `Ask the reporter for what is missing: ${missing.replace(/^The report\b/u, "the report")}`
      : "Ask the reporter for a minimal example and the expected and actual behavior");
  }
  if (row.outcome === "gate_unavailable") return "Check the SonarQube result before advancing the fix.";
  if (row.dispute) return "Check whether the test matches the report before trying a fix.";
  if (row.outcome === "not_reproduced") return "Reproduce the bug by hand before trying a fix.";
  if (row.outcome === "fix_failed") return "Review the failed checks before trying another fix.";
  return "Review where the case stopped before resuming it.";
}

export function buildSbar(row: ReportCase, score?: ScoreCase): Sbar {
  return { situation: situation(row), background: background(row), assessment: assessment(row, score), recommendation: recommendation(row, score) };
}

export function sbarLines(row: ReportCase, score?: ScoreCase): (readonly [string, string])[] {
  const handover = buildSbar(row, score);
  return (Object.keys(labels) as (keyof Sbar)[]).map((part) => [labels[part], handover[part]] as const);
}
