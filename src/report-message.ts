import { refusalStatus } from "./report-cases.ts";
import type { ReportCase } from "./report-cases.ts";
import type { ReportAction, ReportData } from "./report-data.ts";
import { escapeMarkdown } from "./report-markdown.ts";
import { outcomeGroup, outcomeLabels, reportHeadline, waitingForGate } from "./report-outcomes.ts";
import type { OutcomeGroup } from "./report-outcomes.ts";
import { buildSbar, gateRejected } from "./report-sbar.ts";
import { duration } from "./report-time.ts";
import type { ScoreResult } from "./score-data.ts";

function urgency(row: ReportCase, result: ScoreResult | undefined, scored: boolean): number {
  if (result === "wrong") return 0;
  if ((!scored && waitingForGate(row)) || gateRejected(row)) return 1;
  if (result === "fixes the report, differs from the maintainers") return 2;
  if (result === "cannot compare") return 3;
  if (result === "matches") return 4;
  return row.outcome === "fixed" ? 5 : 6;
}

function summary(data: ReportData) {
  const scores = new Map(data.score?.cases.map((entry) => [entry.case, entry]));
  const rows = [...data.solved, ...data.cold];
  const ranks = new Map(rows.map((row) => [row.id, urgency(row, scores.get(row.id)?.result, Boolean(data.score))]));
  const waiting = new Set(data.cold.filter(waitingForGate).map(({ id }) => id));
  const withLink = new Set(data.actions.filter(({ url }) => url).map(({ id }) => id));
  const saved = data.actions.map((action) => action.url && waiting.has(action.id) ? { ...action, label: "Check SonarQube" } : action);
  const unscheduled = data.cold.flatMap(({ id, pr }) => waiting.has(id) && !withLink.has(id) ? [{ id, url: pr?.url, label: "Check SonarQube" }] : []);
  const actions = [...saved, ...unscheduled].sort((a, b) => (ranks.get(a.id) ?? 6) - (ranks.get(b.id) ?? 6));
  const ranked = rows.find((row) => row.id === actions[0]?.id);
  const first = rows.filter(({ id }) => (ranks.get(id) ?? 6) < 6).sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!)[0];
  const row = first ?? ranked ?? data.cold[0];
  if (!row) return { actions, recommendation: "" };
  const value = escapeMarkdown(buildSbar(row, scores.get(row.id)).recommendation);
  const preview = value.length > 200 ? `${value.slice(0, 199).trimEnd()}…` : value;
  return { actions, recommendation: `${row.id} recommendation: ${preview}` };
}

function totalsLine(data: ReportData): string {
  if (!data.date) return "Totals are unknown. See the report for details.";
  const { total, fixed, cold } = data.counts;
  const waiting = data.score ? 0 : data.cold.filter(waitingForGate).length;
  const atLarge = cold - waiting;
  return `Totals: ${total} ${total === 1 ? "report" : "reports"}${fixed ? ` · ${fixed} fixed` : ""}` +
    `${waiting ? ` · ${waiting} waiting for SonarQube` : ""}${atLarge ? ` · ${atLarge} still at large` : ""}.`;
}

function actionLine({ id, label, url }: ReportAction): string {
  return `${id}: ${label}${url ? ` — ${url}` : ""}`;
}

function reasonGroups(rows: readonly ReportCase[]): Map<OutcomeGroup, string[]> {
  const groups = new Map<OutcomeGroup, string[]>();
  for (const row of rows) {
    if (waitingForGate(row)) continue;
    const group = outcomeGroup(row);
    const ids = groups.get(group) ?? [];
    ids.push(row.id);
    groups.set(group, ids);
  }
  return groups;
}

function addReasons(groups: ReadonlyMap<OutcomeGroup, string[]>, budget: number, omitted: Set<string>): string[] {
  const lines: string[] = [];
  for (const [group, ids] of groups) {
    const suffix = group === "refusal" ? `. ${refusalStatus}` : "";
    const prefix = `${outcomeLabels[group]} (${ids.length}): `;
    let size = prefix.length + suffix.length + 1;
    let end = 0;
    for (const id of ids) {
      const next = size + id.length + (end ? 2 : 0);
      if (next > budget) break;
      size = next;
      end++;
    }
    if (end) {
      lines.push(prefix + ids.slice(0, end).join(", ") + suffix);
      budget -= size;
    }
    for (const id of ids.slice(end)) omitted.add(id);
  }
  return lines;
}

export function renderReportMessage(data: ReportData): string {
  const { actions, recommendation } = summary(data);
  const headline = reportHeadline(data);
  const totals = totalsLine(data);
  const sleep = data.timeline.sleep ? `The computer slept for ${duration(data.timeline.sleep)}.` : "";
  const groups = reasonGroups(data.cold);
  const omitted = new Set<string>();
  const omittedLine = (n: number) => `And ${n} more ${n === 1 ? "case" : "cases"} in the full report.`;
  const reserved = [headline, recommendation, totals, sleep, "Needs you", "Cold cases", omittedLine(data.counts.total)];
  let budget = 1499 - reserved.reduce((size, line) => size + line.length + 1, 0);
  const add = (line: string) => {
    if (line.length + 1 > budget) return false;
    budget -= line.length + 1;
    return true;
  };
  const recoveries = data.timeline.marks.flatMap(({ recovery }) => recovery && add(recovery) ? [recovery] : []);
  const needs: string[] = [];
  for (const action of actions) {
    const line = actionLine(action);
    if (add(line)) needs.push(line);
    else omitted.add(action.id);
  }
  const reasons = addReasons(groups, budget, omitted);
  return [headline, needs.length ? "Needs you" : "", ...needs, recommendation, ...recoveries,
    reasons.length ? "Cold cases" : "", ...reasons, omitted.size ? omittedLine(omitted.size) : "", totals, sleep].filter(Boolean).join("\n") + "\n";
}
