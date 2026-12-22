import type { ReportCase } from "./report-cases.ts";
import type { ReportData } from "./report-data.ts";
import { h, paragraphs } from "./report-html-values.ts";
import { caseGroupLabel, groupLabels, groups, shape } from "./report-shapes.ts";
import type { Group } from "./report-shapes.ts";
import { reportHeadline, reportIntro } from "./report-outcomes.ts";
import { duration } from "./report-time.ts";

export interface GroupedCase { row: ReportCase; group: Group }

function tile({ row, group }: GroupedCase, index: number): string {
  const label = `${row.id}: ${caseGroupLabel(row, group)}`;
  return `<li title="${h(`${label} · ${row.title}`)}">${shape(group, "tile", index)}<span class="sr">${h(label)}</span></li>`;
}

const dots = '<span class="dots" aria-hidden="true"></span>';

function tally(group: Group, cases: GroupedCase[]): string {
  if (!cases.length) return "";
  const labels = new Set(cases.map(({ row }) => caseGroupLabel(row, group)));
  const label = labels.size === 1 ? [...labels][0]! : groupLabels[group];
  return `<li class="tally-${group}">${shape(group)}<span>${h(label)}</span>${dots}<b>${cases.length}</b></li>`;
}

export function renderPoster(data: ReportData, cases: readonly GroupedCase[]): string {
  const grouped = groups.map((group) => ({ group, cases: cases.filter((entry) => entry.group === group) }));
  const tiles = grouped.flatMap(({ cases }) => cases.map((entry, index) => tile(entry, index))).join("");
  const rows = grouped.map(({ group, cases }) => tally(group, cases)).join("");
  const { work, waiting, gap, sleep } = data.timeline;
  const time = data.date ? `<p class="time">${duration(work + waiting + gap + sleep)} unattended · ${duration(work)} working</p>` : "";
  return `<section class="poster" aria-labelledby="headline"><ol class="grid" role="list" aria-label="${cases.length} bug reports, one tile each">${tiles}</ol>
<div class="side"><p class="vert" aria-hidden="true">NIGHT${data.posterDate ? ` · ${h(data.posterDate)}` : ""}</p><div><p class="kicker">Stage clear</p><h1 id="headline">${h(reportHeadline(data))}</h1>
<ol class="tally" role="list">${rows}<li class="total"><span>Bug reports</span>${dots}<b>${cases.length}</b></li></ol>${time}
${data.intro.length || data.date ? `<div class="intro">${paragraphs([data.date, ...reportIntro(data)].filter(Boolean))}</div>` : ""}</div></div></section>`;
}
