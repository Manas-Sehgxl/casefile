import { createHash } from "node:crypto";
import { readCase } from "./case-state.ts";
import type { CaseState, Outcome, Step } from "./case-state.ts";
import { reportChecks } from "./report-checks.ts";
import type { ReportChecks } from "./report-checks.ts";
import type { RunEvent } from "./run-log.ts";
import { missing, readText } from "./durable.ts";
import { caseDirectory, pathWithin } from "./night-paths.ts";
import { unknownHistory } from "./history.ts";
import type { ModelChoice } from "./model-choice.ts";
import { asRecord, checkPrNumber } from "./publish-values.ts";
import { repoName } from "./publisher-command.ts";
import type { Verdict } from "./verdict.ts";

export { caseIdPattern } from "./night-paths.ts";
const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export function journalRows(root: string, name: string): unknown[] | undefined {
  try {
    const text = readText(pathWithin(root, name));
    return text.split("\n").slice(0, -1).map((line): unknown => JSON.parse(line));
  } catch (error) { if (!missing(error)) throw error; }
}

export function safeText(value: string): string {
  return value.replace(/[^\S\n\t]/gu, " ").replace(/[\p{Cc}\p{Cf}]/gu, (c) => c === "\n" || c === "\t" ? c : "");
}

function oneLine(value?: string): string | undefined {
  return value && safeText(value).replace(/\s+/gu, " ").trim() || undefined;
}

export function reporterTitle(value: unknown): string | undefined {
  if (typeof value !== "string" || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return;
  const title = oneLine(value);
  if (title && [...title].length <= 80 && title.split(" ").length <= 12) return title;
}

export const refusalStatus = "The model provider refused this request.";

const outcomes: Record<Outcome, string> = {
  fixed: "The fix passed SonarQube’s checks.",
  fix_unchecked: "The fix passed local checks, but SonarQube hasn’t checked it.",
  fix_failed: "The crew didn’t find a fix that passed all checks.",
  gate_unavailable: "The crew couldn’t confirm whether the fix passed SonarQube’s checks.",
  cannot_tell: "The report did not give the crew enough to reproduce the bug.",
  not_reproduced: "The crew could not reproduce the bug.",
  reproduction_disputed: "The crew did not agree that the test matched the report.",
  error: "An error stopped work on this case.",
};

export interface ReportCase {
  id: string;
  title: string;
  plainTitle?: string;
  model?: ModelChoice;
  titleRefused?: boolean;
  outcome?: Outcome;
  status: string;
  reason?: string;
  fixedGateFinding?: string;
  dispute: boolean;
  titleEligible: boolean;
  pr?: { url: string; open: boolean; number?: number; draft?: boolean };
  step?: Step;
  refused?: boolean;
  readerReason?: string;
  hadFix?: boolean;
  lateGate?: boolean;
  checks?: ReportChecks;
  historyKind?: NonNullable<CaseState["history"]>["kind"];
  historyStarted?: boolean;
  expected?: string;
  library: string;
  culprit?: { sha: string; url?: string; subject?: string; date?: string; steps?: number };
  historyStatus: string;
  actual?: string;
  source?: string;
  failure?: { test: string; line: string };
  observations?: ReportObservation[];
}

export interface ReportObservation { sha: string; verdict: Verdict }

function observation(value: unknown, hash: string): ReportObservation[] {
  const row = asRecord(value);
  if (row?.reproHash !== hash || !isSha(row.sha)) return [];
  const verdict = asRecord(row.verdict);
  if (verdict?.kind === "bug" || verdict?.kind === "good") return [{ sha: row.sha, verdict: { kind: verdict.kind } }];
  if (verdict?.kind === "untestable" && typeof verdict.reason === "string") {
    return [{ sha: row.sha, verdict: { kind: verdict.kind, reason: safeText(verdict.reason) } }];
  }
  return [];
}

export function isSha(value: unknown): value is string { return typeof value === "string" && shaPattern.test(value); }

function findFailure(output?: string): ReportCase["failure"] {
  const tests = new Map<string, { test: string; line?: string }>();
  for (const line of output?.split("\n") ?? []) {
    if (!line.startsWith("{")) continue;
    let row: Record<string, unknown> | undefined;
    try { row = asRecord(JSON.parse(line)); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    if (!row || typeof row.Package !== "string" || typeof row.Test !== "string") continue;
    const key = JSON.stringify([row.Package, row.Test]);
    if (row.Action === "run") tests.set(key, { test: safeText(row.Test) });
    const test = tests.get(key);
    if (!test) continue;
    if (row.Action === "fail" && test.line) return { test: test.test, line: test.line };
    if (row.Action !== "output" || typeof row.Output !== "string") continue;
    const marker = row.Output.split("\n").find((part) => part.includes("CASEFILE_BUG:"));
    if (marker) test.line = safeText(marker).trim();
  }
}

function pullRequest(pr: CaseState["pr"]): ReportCase["pr"] {
  if (!pr || typeof pr.repo !== "string") return;
  try {
    checkPrNumber(pr.number);
    return { url: `https://github.com/${repoName(pr.repo)}/pull/${pr.number}`, open: pr.state === "open", number: pr.number, draft: pr.draft === true };
  } catch { return; }
}

function commitUrl(repo: unknown, sha: string): string | undefined {
  if (typeof repo !== "string") return;
  try { return `https://github.com/${repoName(repo)}/commit/${sha}`; } catch { return; }
}

function commitDate(value: string | undefined): string | undefined {
  const day = value?.match(/^\d{4}-\d{2}-\d{2}(?=T|$)/)?.[0];
  if (!day) return;
  const date = new Date(day);
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(day)) return;
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(date);
}

function culprit(history: CaseState["history"], repo: unknown): ReportCase["culprit"] {
  if (history?.kind !== "culprit" || !isSha(history.sha)) return;
  return { sha: history.sha, url: commitUrl(repo, history.sha), subject: oneLine(history.subject), date: commitDate(history.authorDate),
    steps: Number.isSafeInteger(history.steps) && history.steps >= 0 ? history.steps : undefined };
}

function historyStatus(history: CaseState["history"], found: ReportCase["culprit"]): string {
  if (found) return `The crew found ${found.sha.slice(0, 7)}.`;
  if (history?.kind === "history_unknown") return unknownHistory(history.untestableReleases);
  if (history?.kind === "always_broken") return "The bug appeared in the oldest release the crew could test.";
  if (history?.kind === "suspects") return "The crew could not identify a single culprit.";
  if (history?.kind === "not_reproduced") return "The bug did not appear in the latest version tested.";
  return "";
}

function fixedGateFinding(state?: CaseState): string | undefined {
  if (state?.outcome !== "fixed") return;
  const findings = [...new Set(state.gateFailures?.map(oneLine).filter(Boolean))];
  if (findings.length) return `SonarQube found ${findings.join("; then ")}. Tirion fixed it, and the later attempt passed.`;
}

export function loadReportCase(stateDir: string, id: string, title?: string, events: readonly RunEvent[] = []): ReportCase {
  const dir = caseDirectory(stateDir, id);
  let state: CaseState | undefined;
  try { state = readCase(dir); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  const plainTitle = oneLine(state?.report?.title);
  const outcome = state?.outcome;
  const refused = state?.errorKind === "refused";
  const status = outcome && Object.hasOwn(outcomes, outcome) ? outcomes[outcome] : "Outcome unknown.";
  const reason = state?.reason || (outcome && outcome !== "fixed" ? state?.feedback : undefined);
  const source = state?.repro?.source;
  const hash = source && createHash("sha256").update(source).digest("hex");
  const found = culprit(state?.history, state?.target?.githubRepo);
  return { id, library: id.slice(0, id.lastIndexOf("-")), title: title ?? plainTitle ?? "", plainTitle, outcome, model: state?.model,
    status: refused ? refusalStatus : status,
    reason: reason?.trim() ? safeText(reason).trim() : undefined, dispute: outcome === "reproduction_disputed",
    titleEligible: !refused, fixedGateFinding: fixedGateFinding(state),
    pr: pullRequest(state?.pr), culprit: found, historyStatus: historyStatus(state?.history, found), historyKind: state?.history?.kind,
    historyStarted: state?.step === "history" || events.some(({ step }) => step === "history"),
    step: state?.step, refused, readerReason: oneLine(state?.reading?.reason),
    hadFix: Boolean(state?.candidate || state?.fixChecked), checks: reportChecks(state, events), lateGate: Boolean(state?.lateGate),
    expected: oneLine(state?.reading?.expected), actual: oneLine(state?.reading?.actual), source: source && safeText(source), failure: findFailure(state?.repro?.output),
    observations: hash ? journalRows(dir, "history.jsonl")?.flatMap((row) => observation(row, hash)) : undefined };
}

export function verdictLabel(verdict: Verdict): string {
  if (verdict.kind === "untestable") return `Untestable: ${verdict.reason}`;
  return verdict.kind === "good" ? "Passed" : "Reproduced the bug";
}
