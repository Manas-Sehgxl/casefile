import type { ReportCase } from "./report-cases.ts";
import type { ReportData } from "./report-data.ts";
import { h } from "./report-html-values.ts";
import { groups, shape } from "./report-shapes.ts";
import { clock, reportDateTime } from "./report-time.ts";
import { renderScoreDetails } from "./score-view.ts";

function scoreHeading(data: ReportData): string {
  const score = data.score!;
  const compared = score.cases.filter((row) => (row.a?.kind === "pass" || row.a?.kind === "fail") && row.result !== "cannot compare").length;
  return compared ? `${score.counts.matches} of the ${compared} fixes that we could compare match the maintainers` : "How often was the crew right?";
}

function posterOrder(cases: readonly { row: ReportCase; group: Parameters<typeof shape>[0] }[]) {
  return groups.flatMap((group) => cases.filter((entry) => entry.group === group));
}

function hintRow(label: string, cases: { row: ReportCase; group: Parameters<typeof shape>[0] }[]): string {
  return `<li><p><b>${cases.length}</b> ${label}</p><span class="units">${cases.map(({ group }) => shape(group)).join("")}</span></li>`;
}

function hints(data: ReportData, cases: readonly { row: ReportCase; group: Parameters<typeof shape>[0] }[]): string {
  if (!data.hints) return "";
  const ordered = posterOrder(cases);
  const suggested = ordered.filter(({ row }) => data.hints!.has(row.id));
  const other = ordered.filter(({ row }) => !data.hints!.has(row.id));
  const matches = ordered.filter(({ group }) => group === "match");
  const allMatchesHinted = matches.length > 0 && matches.every(({ row }) => data.hints!.has(row.id));
  const note = allMatchesHinted ? "<p class=\"note\">Every match came from a report with a hint. The sample is too small to say more.</p>" : "";
  return `<div class="split"><h3>Did the report give the answer away?</h3><ul>${hintRow("reports suggest a fix or link to one", suggested)}${hintRow("reports do not", other)}</ul>${note}</div>`;
}

function seal(data: ReportData): string {
  const sealed = data.score?.sealed;
  if (!sealed || !sealed.verified) return "";
  const start = data.stepTimes?.nightStart;
  const end = data.stepTimes?.nightEnd;
  const time = (value: number | undefined) => value === undefined ? "Not recorded" : clock(value);
  return `<div class="chain"><h3>The rules came first</h3><ol role="list"><li><b>${h(reportDateTime(sealed.sealedAt))}</b><span>Answer key sealed on GitHub</span></li><li><b>${time(start)}</b><span>Night started</span></li><li><b>${time(end)}</b><span>Night ended</span></li><li class="done"><b>Opened</b><span>Fingerprint <code>${h(sealed.commitment.slice(0, 12))}</code> matches</span></li></ol></div>`;
}

export function renderReportScore(data: ReportData, cases: readonly { row: ReportCase; group: Parameters<typeof shape>[0] }[], reports: ReadonlyMap<string, ReportCase>): string {
  if (!data.score) return "";
  const pair = [hints(data, cases), seal(data)].filter(Boolean).join("");
  return `<section class="score" aria-labelledby="score"><h2 id="score">${h(scoreHeading(data))}</h2><p class="lede">After the night, the scorer runs the maintainers’ test on the crew’s fix, and the crew’s test on the maintainers’ fix. A match passes both.</p>${pair ? `<div class="pair">${pair}</div>` : ""}<details class="more"><summary>See every cross-check</summary>${renderScoreDetails(data.score, h, reports, data.hints)}</details></section>`;
}
