import type { ReportCase } from "./report-cases.ts";
import type { ReportData } from "./report-data.ts";
import { facts, h, link, paragraphs, text } from "./report-html-values.ts";
import type { GroupedCase } from "./report-poster.ts";
import { caseGroupLabel, shape } from "./report-shapes.ts";
import type { Group } from "./report-shapes.ts";
import { modelLabel, refusalMessage } from "./model-choice.ts";
import { sbarLines } from "./report-sbar.ts";
import { resultLabel } from "./score-view.ts";
import { reviewNote, waitingForGate } from "./report-outcomes.ts";
import type { ScoreCase } from "./score-data.ts";

const rank: Partial<Record<Group, number>> = { wrong: 0, waiting: 1, rejected: 1, gate: 1, more: 2, match: 3, nocmp: 4, fixed: 5 };

function details(row: ReportCase, mixedModels?: boolean): string {
  return paragraphs([
    row.status, row.reason, row.fixedGateFinding, row.historyStatus,
    row.plainTitle && row.plainTitle !== row.title ? `Report: ${row.plainTitle}` : undefined,
    mixedModels ? `Model: ${modelLabel(row.model)}` : undefined,
    row.titleRefused ? `Reporter: ${refusalMessage(row.model)}` : undefined,
  ].filter((line): line is string => !!line));
}

function reason(row: ReportCase, group: Group): string {
  if (row.refused) return "Refused";
  if (group === "thin") return "Declined";
  if (group === "gate") return "Not fixed";
  if (group === "refused") return "Error";
  return row.status;
}

function reviewLink(row: ReportCase): string {
  if (!row.pr) return "";
  const label = !row.pr.open ? "View pull request" : row.outcome === "fixed" ? "Review fix" : row.pr.draft ? "Inspect draft" : "Inspect pull request";
  return link(`${label}${row.pr.number ? ` #${h(row.pr.number)}` : ""}`, row.pr.url);
}

function rowLabel({ row, group }: GroupedCase, scored: boolean, score?: ScoreCase): string {
  if (!scored) return caseGroupLabel(row, group);
  if (row.refused) return "Refused";
  if (!row.pr) return row.outcome === "fixed" ? "Fixed" : reason(row, group);
  if (group === "wrong") return "Check first";
  if (group === "gate") return "Not fixed";
  return score ? resultLabel(score.result) : caseGroupLabel(row, group);
}

function caseRow(entry: GroupedCase, mixedModels: boolean | undefined, scored: boolean, score?: ScoreCase): string {
  const { row, group } = entry;
  const label = rowLabel(entry, scored, score);
  const open = row.pr && group === "wrong" ? " open" : "";
  const handover = facts(sbarLines(row, score).map(([name, value]) => [name, text(value)]), "sbar");
  return `<li class="r-${group}"><details id="${h(row.id)}"${open}><summary>${shape(group)}<span class="cid">${text(row.id)}</span><span class="ttl">${text(row.title)}</span><span class="sc">${text(label)}</span>${row.pr ? `<span class="pr">${reviewLink(row)}</span>` : ""}</summary>
${handover}<div class="case-notes">${details(row, mixedModels)}</div></details></li>`;
}

export function renderCaseSections(data: ReportData, cases: readonly GroupedCase[], scores: ReadonlyMap<string, ScoreCase>): { needs: string; cold: string; fixed: string } {
  const prs = cases.filter(({ row }) => row.pr).sort((a, b) => (rank[a.group] ?? 6) - (rank[b.group] ?? 6));
  const disputes = data.actions.filter(({ url }) => !url);
  const list = (entries: GroupedCase[]) => entries.length ? `<ol class="case-list" role="list">${entries.map((entry) => caseRow(entry, data.mixedModels, Boolean(data.score), scores.get(entry.row.id))).join("")}</ol>` : "";
  const note = data.score ? "" : reviewNote(prs.map(({ row }) => row));
  const needs = prs.length || disputes.length ? `<section class="results" aria-labelledby="needs"><h2 id="needs">Needs you</h2>${note ? `<p>${h(note)}</p>` : ""}
${prs.length ? '<p class="lede">Every pull request, in the order to check them. Open one for its handover.</p>' : ""}${list(prs)}
${disputes.length ? `<ul>${disputes.map(({ id, label }) => `<li><a href="#${h(id)}">${h(id)}: ${h(label)}</a></li>`).join("")}</ul>` : ""}</section>` : "";
  const finished = (row: ReportCase) => row.outcome === "fixed" || (!data.score && waitingForGate(row));
  const cold = list(cases.filter(({ row }) => !row.pr && !finished(row)));
  const fixed = list(cases.filter(({ row }) => !row.pr && finished(row)));
  return { needs, cold: cold ? `<section class="results blocked" aria-labelledby="cold"><h2 id="cold">No fix</h2><p class="lede">Open a case for its handover.</p>${cold}</section>` : "",
    fixed: fixed ? `<section class="results blocked" aria-labelledby="fixed"><h2 id="fixed">Fixes without a pull request</h2>${fixed}</section>` : "" };
}
