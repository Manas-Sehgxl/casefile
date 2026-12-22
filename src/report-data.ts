import { checkPath } from "./history-git.ts";
import { readJson } from "./durable.ts";
import { readReportHints, readReportPatches } from "./report-attachments.ts";
import type { MaintainerFixes, ReportPatch } from "./report-patch.ts";
import { buildReportSteps } from "./report-steps.ts";
import type { ReportStepTimes } from "./report-steps.ts";
import { asRecord } from "./publish-values.ts";
import { modelLabel } from "./model-choice.ts";
import { caseIdPattern, isSha, journalRows, loadReportCase, reporterTitle, safeText, verdictLabel } from "./report-cases.ts";
import type { ReportCase, ReportObservation } from "./report-cases.ts";
import { buildTimeline, duration, reportDates, reportSupervisorLine } from "./report-time.ts";
import type { ReportTimeline } from "./report-time.ts";
import type { RunEvent } from "./run-log.ts";
import type { Score } from "./score-data.ts";
import { waitingForGate } from "./report-outcomes.ts";
import { readSupervisorLog } from "./supervisor-log.ts";
import { pathWithin } from "./night-paths.ts";

export interface ReportPaths { nightDir: string; stateDir: string }
export interface ReportAction { id: string; label: string; url?: string }
interface EvidenceRow { sha: string; label: string; verdict: ReportObservation["verdict"]["kind"]; cell?: number; remaining?: number; window?: readonly [number, number] }
export interface ReportEvidence {
  case: ReportCase;
  heading: string;
  grouping?: string;
  releases?: string;
  hasRange: boolean;
  chartLabel: string;
  columns: number;
  rows: EvidenceRow[];
}

export interface ReportPatches { crew: Record<string, ReportPatch>; maintainers: MaintainerFixes }

export interface ReportData {
  headline: string;
  scoredHeadline?: string;
  date: string;
  posterDate?: string;
  caseOrder?: readonly string[];
  intro: string[];
  counts: { total: number; fixed: number; cold: number; pullRequests: number; disputes: number };
  solved: ReportCase[];
  cold: ReportCase[];
  actions: ReportAction[];
  titledCases: ReadonlySet<string>;
  mixedModels?: boolean;
  evidence?: ReportEvidence;
  timeline: ReportTimeline;
  supervision?: string[];
  closing: string[];
  notes: string[];
  score?: Score;
  stepTimes?: ReportStepTimes;
  patches?: ReportPatches;
  hints?: ReadonlySet<string>;
}

const small = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const count = (value: number) => small[value] ?? String(value);
const plural = (value: number, noun: string) => `${count(value)} ${noun}${value === 1 ? "" : "s"}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function readEvents(dir: string): RunEvent[] | undefined {
  return journalRows(dir, "events.jsonl")?.map((value) => {
    const row = asRecord(value);
    if (!row || typeof row.at !== "string" || !Number.isFinite(Date.parse(row.at)) || (row.activity !== "work" && row.activity !== "waiting")) {
      throw new Error("Invalid run journal event.");
    }
    if (row.caseId !== undefined && (typeof row.caseId !== "string" || !caseIdPattern.test(row.caseId))) throw new Error("Invalid run journal case id.");
    return row as unknown as RunEvent;
  });
}

function recordedCases(events: readonly RunEvent[], stateDir: string) {
  const byCase = new Map<string, RunEvent[]>();
  const titledCases = new Set<string>();
  for (const event of events) {
    if (!event.caseId) continue;
    const rows = byCase.get(event.caseId) ?? [];
    rows.push(event);
    byCase.set(event.caseId, rows);
    if (event.kind === "title") titledCases.add(event.caseId);
  }
  const cases = [...byCase].map(([id, rows]) => {
    const title = rows.findLast(({ kind }) => kind === "title");
    return { ...loadReportCase(stateDir, id, reporterTitle(title?.title), rows),
      titleRefused: rows.some(({ kind, titleRefused }) => kind === "title" && titleRefused === true) };
  });
  return { cases, titledCases };
}

function windowFor(window: unknown, positions: ReadonlyMap<string, number>): EvidenceRow["window"] {
  if (!Array.isArray(window) || window.length !== 2 || !window.every(isSha)) return;
  const first = positions.get(window[0]!);
  const last = positions.get(window[1]!);
  if (first !== undefined && last !== undefined && first <= last) return [first, last];
}

function releasesChecked(steps: NonNullable<RunEvent["bisect"]>[]): string | undefined {
  const tags = new Set(steps.flatMap(({ phase, tag }) => phase === "release" && typeof tag === "string" && /^[\w./+-]{1,128}$/.test(tag) ? [tag] : []));
  if (tags.size) return `Before narrowing the search, the crew checked ${new Intl.ListFormat("en", { type: "conjunction" }).format(tags)}.`;
}

function evidenceRows(main: ReportCase, steps: NonNullable<RunEvent["bisect"]>[], positions: ReadonlyMap<string, number>, hasRange: boolean): EvidenceRow[] {
  const observations = main.observations ?? [];
  const bySha = new Map(observations.map(({ sha, verdict }) => [sha, verdict]));
  const bisect = steps.filter(({ phase, sha }) => phase === "bisect" && bySha.has(sha));
  if (!bisect.length) return observations.map(({ sha, verdict }) => ({ sha, cell: positions.get(sha), label: verdictLabel(verdict), verdict: verdict.kind }));
  return bisect.map(({ sha, remaining, window }) => {
    const verdict = bySha.get(sha)!;
    return { sha, cell: positions.get(sha), label: verdictLabel(verdict), verdict: verdict.kind,
      remaining: Number.isSafeInteger(remaining) && remaining > 0 ? remaining : undefined,
      window: hasRange ? windowFor(window, positions) : undefined };
  });
}

function makeEvidence(solved: ReportCase[], events: readonly RunEvent[]): ReportEvidence | undefined {
  let main: ReportCase | undefined;
  for (const row of solved) {
    if (!row.culprit) continue;
    if (!main || (row.culprit.steps ?? -1) > (main.culprit?.steps ?? -1)) main = row;
  }
  if (!main?.culprit) return;
  const sha = main.culprit.sha.slice(0, 7);
  const range = events.findLast((event) => event.caseId === main.id && Array.isArray(event.range) && event.range.every(isSha))?.range;
  const observations = main.observations ?? [];
  const layout = range?.includes(main.culprit.sha) ? range : observations.map(({ sha }) => sha);
  const groupSize = layout.length <= 40 ? 1 : Math.ceil(layout.length / 28);
  const positions = new Map(layout.map((sha, i) => [sha, Math.floor(i / groupSize)]));
  const hasRange = layout === range;
  const steps = events.flatMap(({ caseId, bisect }) => caseId === main.id && bisect ? [bisect] : []);
  const rows = evidenceRows(main, steps, positions, hasRange);
  const heading = hasRange ? `How the crew found ${sha} among ${layout.length} commits` : `How the crew found ${sha}`;
  return { case: main, heading, hasRange, releases: releasesChecked(steps),
    columns: Math.ceil(layout.length / groupSize), rows,
    grouping: groupSize > 1 ? `Each cell groups up to ${groupSize} commits.` : undefined,
    chartLabel: `Commit search for ${main.id}. ${rows.length} tests.` };
}

function actionsFor(cases: ReportCase[]): ReportAction[] {
  return cases.flatMap(({ id, pr, dispute, outcome }) => {
    const rows: ReportAction[] = [];
    if (pr?.open) rows.push({ id, url: pr.url, label: outcome === "fixed" ? "Review the fix" : "Inspect the open pull request" });
    if (dispute) rows.push({ id, label: "Decide whether the test matches the report" });
    return rows;
  });
}

function tokens(events: readonly RunEvent[]): string | undefined {
  const seen = new Set<string>();
  const fields = ["inputTokens", "outputTokens", "reasoningTokens"] as const;
  const totals = new Map<string, number>();
  const partial = new Set<string>();
  for (const { call, caseId } of events) {
    if (!call || !caseId || typeof call.id !== "string") continue;
    const key = `${caseId}/${call.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const field of fields) {
      const n = call.usage?.[field];
      if (n === undefined || !Number.isSafeInteger(n) || n < 0) partial.add(field);
      else totals.set(field, (totals.get(field) ?? 0) + n);
    }
  }
  const labels = fields.flatMap((field) => {
    const n = totals.get(field);
    return n ? [`${partial.has(field) ? "at least " : ""}${n.toLocaleString("en-US")} ${field.replace("Tokens", "")}`] : [];
  });
  return labels.length ? labels.join(", ") : undefined;
}

function usageByModel(cases: ReportCase[], events: readonly RunEvent[]): Map<string, RunEvent[]> {
  const labels = new Map(cases.map(({ id, model }) => [id, modelLabel(model)]));
  const groups = new Map([...labels.values()].map((label) => [label, [] as RunEvent[]]));
  for (const event of events) {
    if (event.caseId && event.call) groups.get(labels.get(event.caseId) ?? "")?.push(event);
  }
  return groups;
}

function opening(cases: ReportCase[], actions: ReportAction[]): string[] {
  if (!cases.length) return [];
  const names = [...new Set(cases.map(({ library }) => library))];
  const place = names.length === 1 ? ` for the ${names[0]} library` : "";
  const reviews = actions.filter(({ label }) => label === "Review the fix").length;
  const review = reviews === 1 ? "One fix is ready for your review."
    : reviews === 2 && cases.filter(({ outcome }) => outcome === "fixed").length === 2 ? "Both fixes are ready for your review."
    : `${capital(count(reviews))} fixes are ready for your review.`;
  return [`The crew read ${plural(cases.length, "bug report")}${place}.`, ...(reviews ? [review] : [])];
}

function recordNote(journal: RunEvent[] | undefined, cases: ReportCase[], timeline: ReportTimeline, evidence?: ReportEvidence): string[] {
  if (!journal?.length) return ["There are no saved records for this night, so the totals are unknown."];
  const gaps = [journal.at(-1)?.kind !== "complete" ? "how the night ended" : "",
    cases.some(({ outcome }) => !outcome) ? "how some cases ended" : "",
    timeline.gap ? `what happened during ${duration(timeline.gap)} between stops and restarts` : "",
    evidence && !evidence.rows.length ? "which commits were tested" : "",
    evidence?.rows.length && !evidence.hasRange ? "the full list of commits searched (the chart shows tests in saved order)" : "",
    evidence && (!evidence.case.failure || !evidence.case.source) ? "all the details of the failing test" : "",
  ].filter(Boolean);
  return gaps.length ? [`The records don’t show ${new Intl.ListFormat("en", { type: "conjunction" }).format(gaps)}.`] : [];
}

function supervisionLines(supervisor: ReturnType<typeof readSupervisorLog>, events: readonly RunEvent[], timeline: ReportTimeline): string[] | undefined {
  if (!supervisor.length) return;
  const covered = new Set(timeline.marks.map(({ resumeIndex }) => resumeIndex));
  const resumes = events.filter(({ kind, message }, index) => typeof message === "string" &&
    (kind === "restart" || (kind === "resume" && !covered.has(index))));
  return [...supervisor, ...resumes].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map(({ at, message }) => reportSupervisorLine(at, safeText(message).replace(/\s+/gu, " ")));
}

export function readReportData({ nightDir, stateDir }: ReportPaths): ReportData {
  checkPath(nightDir);
  checkPath(stateDir);
  const journal = readEvents(nightDir);
  const events = journal ?? [];
  const { cases, titledCases } = recordedCases(events, stateDir);
  const solved = cases.filter(({ outcome }) => outcome === "fixed");
  const cold = cases.filter(({ outcome }) => outcome !== "fixed");
  const actions = actionsFor(cases);
  const pullRequests = actions.filter(({ url }) => url).length;
  const disputes = cases.filter(({ dispute }) => dispute).length;
  const counts = { total: cases.length, fixed: solved.length, cold: cold.length, pullRequests, disputes };
  const fixed = solved.length ? capital(plural(solved.length, "bug")) : "No bugs";
  const ordinaryHeadline = !journal?.length ? "Night records missing" : cases.length === 0 ? "No bug reports tonight"
    : `${fixed} fixed, ${cold.length ? `${count(cold.length)} still at large` : "none at large"}`;
  const waiting = cold.filter(waitingForGate).length;
  const headline = waiting ? `${fixed} fixed, ${count(waiting)} waiting for SonarQube` : ordinaryHeadline;
  const intro = opening(cases, actions);
  const dates = events[0] ? reportDates(Date.parse(events[0].at)) : undefined;
  const date = dates ? `Night of ${dates.long}` : "";
  const supervisor = readSupervisorLog(nightDir);
  const timeline = buildTimeline(events, supervisor);
  const stepTimes = journal?.length ? buildReportSteps(events, supervisor) : undefined;
  const patches = readReportPatches(nightDir, stateDir, cases);
  const score = readJson<Score>(pathWithin(nightDir, "score.json"));
  const hints = readReportHints(nightDir, score);
  const usage = tokens(events);
  const groups = usageByModel(cases, events);
  const mixedModels = groups.size > 1;
  const modelTotals = mixedModels ? [...groups].map(([label, rows]) => `${label} tokens: ${tokens(rows) ?? "not recorded"}.`) : [];
  const closing = [timeline.work ? `The crew worked for ${duration(timeline.work)}.` : "",
    timeline.waiting ? `It waited for ${duration(timeline.waiting)}.` : "",
    timeline.sleep ? `The computer slept for ${duration(timeline.sleep)}.` : "", usage ? `AI usage in tokens: ${usage}.` : "",
    ...modelTotals,
  ].filter(Boolean);
  const evidence = makeEvidence(solved, events);
  const notes = recordNote(journal, cases, timeline, evidence);
  return { headline, scoredHeadline: waiting ? ordinaryHeadline : undefined, date, posterDate: dates?.short,
    caseOrder: cases.map(({ id }) => id), intro, counts,
    solved, cold, actions, titledCases, mixedModels, evidence, timeline, supervision: supervisionLines(supervisor, events, timeline), closing, notes,
    ...(stepTimes && { stepTimes }), ...(patches && { patches }), ...(hints && { hints }) };
}
