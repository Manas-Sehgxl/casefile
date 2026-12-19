import { join } from "node:path";
import { checkPath } from "./history-git.ts";
import { asRecord } from "./publish-values.ts";
import { caseIdPattern, isSha, journalRows, loadReportCase, reporterTitle, verdictLabel } from "./report-cases.ts";
import type { ReportCase, ReportObservation } from "./report-cases.ts";
import { buildTimeline, duration } from "./report-time.ts";
import type { ReportTimeline } from "./report-time.ts";
import type { RunEvent } from "./run-log.ts";

export interface ReportPaths { nightDir: string; stateDir: string }
export interface ReportAction { id: string; label: string; url?: string }
interface EvidenceRow { sha: string; label: string; verdict: ReportObservation["verdict"]["kind"]; cell?: number; window?: readonly [number, number] }
export interface ReportEvidence {
  case: ReportCase;
  heading: string;
  caption: string;
  grouping?: string;
  chartLabel: string;
  beetleLabel: string;
  columns: number;
  rows: EvidenceRow[];
}

export interface ReportData {
  headline: string;
  date: string;
  intro: string[];
  counts: { total: number; fixed: number; cold: number; pullRequests: number; disputes: number };
  solved: ReportCase[];
  cold: ReportCase[];
  actions: ReportAction[];
  titledCases: ReadonlySet<string>;
  evidence?: ReportEvidence;
  timeline: ReportTimeline;
  closing: string[];
  notes: string[];
}

const formatter = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });
const small = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const count = (value: number) => small[value] ?? String(value);
const plural = (value: number, noun: string) => `${count(value)} ${noun}${value === 1 ? "" : "s"}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function readEvents(dir: string): RunEvent[] | undefined {
  return journalRows(join(dir, "events.jsonl"))?.map((value) => {
    const row = asRecord(value);
    if (!row || typeof row.at !== "string" || !Number.isFinite(Date.parse(row.at)) || (row.activity !== "work" && row.activity !== "waiting")) {
      throw new Error("Invalid run journal event.");
    }
    if (row.caseId !== undefined && (typeof row.caseId !== "string" || !caseIdPattern.test(row.caseId))) throw new Error("Invalid run journal case id.");
    return row as unknown as RunEvent;
  });
}

function recordedCases(events: readonly RunEvent[], stateDir: string) {
  const ids = new Map<string, string | undefined>();
  const titledCases = new Set<string>();
  for (const event of events) {
    if (!event.caseId) continue;
    if (!ids.has(event.caseId)) ids.set(event.caseId, undefined);
    if (event.kind !== "title") continue;
    titledCases.add(event.caseId);
    ids.set(event.caseId, reporterTitle(event.title));
  }
  return { cases: [...ids].map(([id, title]) => loadReportCase(stateDir, id, title)), titledCases };
}

function windowsFor(events: readonly RunEvent[], id: string, positions: ReadonlyMap<string, number>): Map<string, readonly [number, number]> {
  const windows = new Map<string, readonly [number, number]>();
  for (const { caseId, bisect } of events) {
    if (caseId !== id || !bisect?.window) continue;
    const first = positions.get(bisect.window[0]);
    const last = positions.get(bisect.window[1]);
    if (first !== undefined && last !== undefined && first <= last) windows.set(bisect.sha, [first, last]);
  }
  return windows;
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
  const groupSize = Math.max(1, Math.ceil(layout.length / 28));
  const positions = new Map(layout.map((sha, i) => [sha, Math.floor(i / groupSize)]));
  const windows = layout === range ? windowsFor(events, main.id, positions) : undefined;
  const rows = observations.map(({ sha, verdict }) => ({ sha, cell: positions.get(sha), label: verdictLabel(verdict), verdict: verdict.kind,
    window: windows?.get(sha) }));
  const heading = layout === range ? `How the crew found ${sha} among ${layout.length} commits` : `How the crew found ${sha}`;
  const caption = layout === range ? "Each row marks one recorded test. The cells show positions in the search range."
    : "The original range is missing. Cells show journal order, not positions in history.";
  return { case: main, heading, caption: windows?.size ? `${caption} Blue marks the recorded candidate window.` : caption,
    columns: Math.ceil(layout.length / groupSize), rows,
    grouping: groupSize > 1 ? `Each cell groups up to ${groupSize} commits.` : undefined,
    chartLabel: `Bisect evidence for ${main.id}. ${observations.length} recorded tests.`, beetleLabel: `A beetle holds a sign for commit ${sha}.` };
}

function actionsFor(cases: ReportCase[]): ReportAction[] {
  return cases.flatMap(({ id, pr, dispute, outcome }) => {
    const rows: ReportAction[] = [];
    if (pr?.open) rows.push({ id, url: pr.url, label: outcome === "fixed" ? "Review the fix" : "Inspect the open pull request" });
    if (dispute) rows.push({ id, label: "Settle the reproduction dispute" });
    return rows;
  });
}

function tokens(events: readonly RunEvent[]): string {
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
  const label = (field: string) => totals.has(field) ? `${partial.has(field) ? "at least " : ""}${totals.get(field)!.toLocaleString("en-US")}` : "missing";
  return totals.size ? `Recorded tokens: ${label("inputTokens")} input, ${label("outputTokens")} output, ${label("reasoningTokens")} reasoning.` : "Token usage is missing.";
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
  const headline = !journal ? "Night records missing" : capital(`${plural(solved.length, "bug")} fixed, ${count(cold.length)} still at large`);
  const date = events[0] ? `Night of ${formatter.format(Date.parse(events[0].at))} (UTC)` : "Night date missing";
  const intro = [`The journal lists ${plural(cases.length, "case")}.`, `${capital(plural(pullRequests, "open pull request"))} to review.`,
    `${capital(plural(disputes, "dispute"))} to settle.`];
  const timeline = buildTimeline(events);
  const time = (ms?: number) => ms === undefined ? "missing" : duration(ms);
  const closing = [`Work time: ${time(timeline.work)}.`, `Waiting time: ${time(timeline.waiting)}.`, tokens(events), "It did not merge anything."];
  if (timeline.gap) closing.splice(2, 0, `Untracked time: ${duration(timeline.gap)}.`);
  const notes = !journal ? ["The event journal is missing. Case counts and actions are unknown."] : [];
  if (journal && !events.length) notes.push("The event journal has no complete entries.");
  if (events.length && !events.some(({ kind }) => kind)) notes.push("This journal has no typed stop or restart markers.");
  return { headline, date, intro: journal ? intro : [], counts, solved, cold, actions, titledCases, evidence: makeEvidence(solved, events), timeline, closing, notes };
}
