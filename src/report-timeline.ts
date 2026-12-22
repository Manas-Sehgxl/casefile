import type { ReportData } from "./report-data.ts";
import type { GroupedCase } from "./report-poster.ts";
import { h, link } from "./report-html-values.ts";
import type { RuleClass } from "./report-html-values.ts";
import { clock, duration, short } from "./report-time.ts";
import type { ReportStep, ReportStepSpan } from "./report-steps.ts";

const lanes: readonly (readonly [ReportStep, string])[] = [["read", "Reader"], ["reproduce", "Reproducer"], ["challenge", "Skeptic"], ["history", "History"], ["fix", "Fixer"], ["verify", "Tests"], ["gate", "SonarQube"]];
const percent = (value: number) => `${Math.max(0, Math.min(100, value)).toFixed(3)}%`;

function bounds(data: ReportData): { start: number; end: number; idle: number; tail: boolean; width: number } | undefined {
  const steps = data.stepTimes;
  if (steps?.nightStart === undefined || steps.nightEnd === undefined) return;
  const start = steps.nightStart;
  const end = Math.max(start, steps.nightEnd);
  const tail = steps.lastCaseEnd !== undefined && steps.lastCaseEnd < end && Boolean(data.timeline.finalBacklog);
  return { start, end, idle: tail ? steps.lastCaseEnd! : end, tail, width: tail ? 0.86 : 1 };
}

function warp(time: number, range: NonNullable<ReturnType<typeof bounds>>): number {
  const { start, end, idle, tail, width } = range;
  if (!tail || time <= idle) return width * (time - start) / Math.max(1, idle - start);
  return width + (1 - width) * (time - idle) / Math.max(1, end - idle);
}

function stepTotal(spans: readonly ReportStepSpan[], step: ReportStep): number {
  return spans.filter((span) => span.step === step).reduce((sum, span) => sum + span.end - span.start, 0);
}

function laneBars(spans: readonly ReportStepSpan[], group: string, range: NonNullable<ReturnType<typeof bounds>>, ruleClass: RuleClass): string {
  return spans.map((span) => {
    const left = 100 * warp(span.start, range);
    const right = 100 * warp(span.end, range);
    const title = `${span.caseId} · ${clock(span.start)} · ${short(span.end - span.start)}`;
    return link(`<span class="bar g-${group} ${ruleClass(`left:${percent(left)};width:${percent(Math.max(0.22, right - left))}`)}" title="${h(title)}"><span class="sr">${h(title)}</span></span>`, `#${span.caseId}`);
  }).join("");
}

function ticks(range: NonNullable<ReturnType<typeof bounds>>, ruleClass: RuleClass): string {
  const interval = (range.idle - range.start) / 5 > 25 * 60_000 ? 30 * 60_000 : 15 * 60_000;
  const output: string[] = [];
  let previous = 0;
  for (let time = Math.ceil(range.start / interval) * interval; time < range.idle; time += interval) {
    const left = warp(time, range);
    if (left <= 0.02 || left >= range.width - 0.03 || left - previous < 0.06) continue;
    output.push(`<span class="tick ${ruleClass(`left:${percent(left * 100)}`)}">${clock(time)}</span>`);
    previous = left;
  }
  const end = warp(range.end, range);
  if (range.tail && end - previous >= 0.06) output.push(`<span class="tick last">${clock(range.end)}</span>`);
  return output.join("");
}

function crash(data: ReportData, range: NonNullable<ReturnType<typeof bounds>>, ruleClass: RuleClass): string {
  const point = data.stepTimes?.crash;
  if (!point) return "";
  const position = warp(point.at, range);
  const left = percent(position * 100);
  const late = position > 0.8 ? " late" : "";
  return `<span class="cut${late} ${ruleClass(`left:${left}`)}"><b>${clock(point.at)} SIGKILL</b></span>`;
}

function recoveryText(value: string): string {
  const finished = /^Killed while (.+?) was at (\w+)\. It carried on from there and finished: (.+)\.$/u.exec(value);
  if (finished) return `The kill came during ${finished[1]}, at the step “${finished[2]}”. The crew continued from that step, and the result was “${finished[3]}”.`;
  if (/^Killed while the crew was waiting\. The crew started again\.$/u.test(value)) return "The crew had no work at that time.";
  return value;
}

function laneList(data: ReportData, cases: readonly GroupedCase[], range: NonNullable<ReturnType<typeof bounds>>, ruleClass: RuleClass): string {
  const groups = new Map(cases.map(({ row, group }) => [row.id, group]));
  const spans = data.stepTimes?.spans ?? [];
  return lanes.map(([step, label]) => {
    const matching = spans.filter((span) => span.step === step);
    return `<li><span class="lane">${label}<small>${short(stepTotal(matching, step))}</small></span><span class="track">${matching.map((span) => laneBars([span], groups.get(span.caseId) ?? "unknown", range, ruleClass)).join("")}</span></li>`;
  }).join("");
}

export function renderTimeline(data: ReportData, cases: readonly GroupedCase[], ruleClass: RuleClass): string {
  const range = bounds(data);
  if (!range) return "";
  const crashMark = crash(data, range, ruleClass);
  const tail = range.tail ? `<span class="wait ${ruleClass(`left:${100 * range.width}%;width:${100 * (1 - range.width)}%`)}"><b>Waited ${duration(range.end - range.idle)} for new reports</b></span>` : "";
  const crashText = data.stepTimes?.crash ? `The supervisor killed the crew at ${clock(data.stepTimes.crash.at)} and started it again ${data.stepTimes.crash.recoverySeconds === undefined ? "later" : `${data.stepTimes.crash.recoverySeconds} seconds later`}.` : "";
  const recoveries = data.timeline.marks.flatMap(({ recovery }) => recovery ? [h(recoveryText(recovery))] : []);
  const detail = [crashText, ...recoveries].filter(Boolean).join(" ");
  return `<section class="night" aria-labelledby="timeline"><h2 id="timeline">The night, step by step</h2><p class="lede">${clock(range.start)} to ${clock(range.end)}, local time. Each block is one bug report. Its color is the result.${detail ? ` ${h(crashText)}${recoveries.length ? ` ${recoveries.join(" ")}` : ""}` : ""}</p><div class="sheet" tabindex="0" role="group" aria-label="Steps of the night on a time line"><div class="plot"><div class="axis">${ticks(range, ruleClass)}</div><ol class="lanes" role="list">${laneList(data, cases, range, ruleClass)}</ol><div class="over" aria-hidden="true">${tail}${crashMark}</div></div></div></section>`;
}
