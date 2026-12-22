import type { ReportCase } from "./report-cases.ts";
import type { ReportData } from "./report-data.ts";
import { h, link } from "./report-html-values.ts";
import { caseGroupLabel, groupLabels, groups, shape } from "./report-shapes.ts";
import type { Group } from "./report-shapes.ts";
import type { ScoreCase } from "./score-data.ts";
import { reportHeadline } from "./report-outcomes.ts";
import { clock, duration } from "./report-time.ts";
import type { RuleClass } from "./report-html-values.ts";
import { renderFirstWrongLink } from "./report-morning.ts";

export interface GroupedCase { row: ReportCase; group: Group }
const dots = '<span class="dots" aria-hidden="true"></span>';

function tile(entry: GroupedCase, index: number, done: number, run: number, ruleClass: RuleClass): string {
  const { row, group } = entry;
  const label = `${row.id}: ${caseGroupLabel(row, group)}`;
  const animation = ruleClass(`--done:${done.toFixed(2)}s;--flip:${(run + 0.9 + index * 0.05).toFixed(2)}s`);
  return `<li class="${animation}" title="${h(`${label} · ${row.title}`)}">${link(`${shape(group, "tile", index)}<span class="sr">${h(label)}</span>`, `#${row.id}`)}</li>`;
}

function tally(group: Group, cases: GroupedCase[]): string {
  if (!cases.length) return "";
  const labels = new Set(cases.map(({ row }) => caseGroupLabel(row, group)));
  const label = labels.size === 1 ? [...labels][0]! : groupLabels[group];
  return `<li>${shape(group)}<span>${h(label)}</span>${dots}<b>${cases.length}</b></li>`;
}

function replayTimes(data: ReportData, cases: readonly GroupedCase[], run: number, ruleClass: RuleClass): { done: Map<string, number>; strip: string; kill: string; notch: string; ready: boolean } {
  const steps = data.stepTimes;
  const start = steps?.nightStart;
  const end = steps?.nightEnd;
  const outcomes = new Map<string, number>();
  for (const outcome of steps?.outcomes ?? []) if (!outcomes.has(outcome.caseId)) outcomes.set(outcome.caseId, outcome.at);
  const ready = start !== undefined && end !== undefined && end > start && cases.length > 0 && cases.every(({ row }) => outcomes.has(row.id));
  const tail = ready && steps?.lastCaseEnd !== undefined && end! > steps.lastCaseEnd && Boolean(data.timeline.finalBacklog);
  const idle = tail ? steps!.lastCaseEnd! : end ?? start ?? 0;
  const width = tail ? 0.86 : 1;
  const warp = (value: number) => {
    if (!tail || value <= idle) return width * (value - start!) / Math.max(1, idle - start!);
    return width + (1 - width) * (value - idle) / Math.max(1, end! - idle);
  };
  const unwarp = (value: number) => value <= width
    ? start! + (idle - start!) * value / width
    : idle + (end! - idle) * (value - width) / (1 - width);
  const base = start ?? end ?? 0;
  const strip = Array.from({ length: 49 }, (_, index) => `<i>${clock(ready ? unwarp(index / 48) : base)}</i>`).join("");
  const done = new Map([...outcomes].map(([id, at]) => [id, 0.3 + run * warp(at)]));
  const crash = steps?.crash;
  const at = crash && ready ? warp(crash.at) : 0;
  const killClass = crash && ready ? ruleClass(`--at:${(0.3 + run * at).toFixed(2)}s`) : "";
  const kill = crash && ready ? `<p class="kill ${killClass}"><b>${clock(crash.at)} SIGKILL</b><span>${crash.recoverySeconds === undefined ? "Restart time not recorded" : `Back in ${crash.recoverySeconds} s`}</span></p>` : "";
  const notch = crash && ready ? ruleClass(`left:${(100 * at).toFixed(2)}%`) : "";
  return { done, strip, kill, notch, ready };
}

function posterTime(data: ReportData): string {
  const { work, waiting, gap, sleep } = data.timeline;
  return data.date ? `<p class="time">${duration(work + waiting + gap + sleep)} from start to end · ${duration(work)} of work</p>` : "";
}

export function renderPoster(data: ReportData, cases: readonly GroupedCase[], ruleClass: RuleClass, scores: ReadonlyMap<string, ScoreCase>): string {
  const grouped = groups.map((group) => ({ group, cases: cases.filter((entry) => entry.group === group) }));
  const ordered = grouped.flatMap(({ cases: entries }) => entries);
  const run = 6.4;
  const replay = replayTimes(data, cases, run, ruleClass);
  const tiles = grouped.flatMap(({ cases: entries }) => entries.map((entry, index) => tile(entry, index, replay.done.get(entry.row.id) ?? 0.3, run, ruleClass))).join("");
  const rows = grouped.map(({ group, cases: entries }) => tally(group, entries)).join("");
  const replayControl = `<div class="reel"><span class="clock" aria-hidden="true"><span class="strip">${replay.strip}</span></span><span class="rail" aria-hidden="true"><i class="fill"></i>${replay.notch ? `<i class="notch ${replay.notch}"></i>` : ""}</span><input type="checkbox" id="replay" class="sr"><label for="replay">Replay the night</label></div>`;
  const kill = replay.kill;
  const first = renderFirstWrongLink(data, ordered, scores);
  return `<section class="poster${replay.ready ? " replay-ready" : ""}" aria-labelledby="headline"><div class="board"><ol class="grid" role="list" aria-label="${cases.length} bug reports, one tile each">${tiles}</ol>${kill}${replayControl}</div><div class="side"><p class="vert" aria-hidden="true">NIGHT${data.posterDate ? ` · ${h(data.posterDate)}` : ""}</p><div><p class="kicker">Stage clear</p><h1 id="headline">${h(reportHeadline(data))}</h1><ol class="tally" role="list">${rows}<li class="total"><span>Bug reports</span>${dots}<b>${cases.length}</b></li></ol>${posterTime(data)}${first}</div></div></section>`;
}
