import type { RunEvent } from "./run-log.ts";
import { restartRecovery } from "./report-recovery.ts";

const hour = 3_600_000;
const minute = 60_000;
const clockFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const zone = clockFormat.resolvedOptions().timeZone;
const longDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "long" });
const shortDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "short" });
const zonedClock = new Intl.DateTimeFormat(/^Asia\/(Kolkata|Calcutta)$/.test(zone) ? "en-IN" : "en-US", { timeZoneName: "short" });

export function clock(time: number): string {
  return new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function short(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round(ms % 60_000 / 1000);
  return `${minutes} min${seconds ? ` ${seconds} s` : ""}`;
}

export function reportDates(time: number): { long: string; short: string } {
  return { long: longDate.format(time), short: shortDate.format(time).replaceAll("/", ".") };
}

export function reportDateTime(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "at an unrecorded time";
  const name = zonedClock.formatToParts(time).find(({ type }) => type === "timeZoneName")?.value;
  return `${reportDates(time).long}, ${clockFormat.format(time)} ${name ?? zone}`;
}

export function reportSupervisorLine(at: string, message: string): string {
  const local = message.replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})\b/gu, (stamp) => {
    const time = Date.parse(stamp);
    return Number.isFinite(time) ? clockFormat.format(time) : stamp;
  });
  return `${clockFormat.format(Date.parse(at))} · ${local}`;
}

export function duration(ms: number): string {
  if (ms > 0 && ms < 1000) return "less than 1 s";
  const seconds = Math.floor(ms / 1000);
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return parts.flatMap((n, i) => n ? [`${n} ${["h", "min", "s"][i]}`] : []).join(" ") || "0 s";
}

type Mode = "work" | "waiting" | "gap" | "sleep";
interface Span { start: number; end: number; mode: Mode; caseId?: string }
interface Position { left: number; label: string }
interface Bar extends Position { width: number }
export interface ReportTimeline {
  zone: string;
  ticks: Position[];
  cases: Map<string, Bar[]>;
  idle: Bar[];
  finalBacklog?: { range: string; restarted: boolean };
  marks: (Position & { kind: "stop" | "restart"; recovery?: string; resumeIndex?: number })[];
  work: number;
  waiting: number;
  gap: number;
  sleep: number;
}

function modeBetween(a: RunEvent, b: RunEvent): Mode {
  if (a.kind === "stop" || a.kind === "complete" || b.kind === "restart") return "gap";
  return a.activity;
}

function addSpan(spans: Span[], span: Span): void {
  if (span.end <= span.start) return;
  const last = spans.at(-1);
  if (last?.end === span.start && last.mode === span.mode && last.caseId === span.caseId) last.end = span.end;
  else spans.push(span);
}

function caseWork(event: RunEvent, mode: Mode, reporting: boolean): string | undefined {
  if (mode !== "work" || reporting || event.step === "finish" && event.message?.startsWith("Reporter")) return;
  if (event.message?.startsWith("Outcome: ")) return;
  return event.caseId;
}

function spansOf(events: readonly RunEvent[]): { spans: Span[]; backlogWait: Span[]; backlogStart?: number } {
  const spans: Span[] = [];
  const backlogWait: Span[] = [];
  let activity = events[0];
  let reporting = false;
  let backlogStart: number | undefined;
  for (let i = 1; activity && i < events.length; i++) {
    const a = events[i - 1]!;
    const b = events[i]!;
    if (a.kind !== "sleep") activity = a;
    if (a.kind === "reporting" || a.kind === "title") reporting = true;
    const start = Date.parse(a.at);
    if (!reporting && a.caseId && a.activity === "work") backlogStart = undefined;
    if (a.kind !== "sleep" && !a.caseId && a.step === "night" && a.activity === "waiting") backlogStart ??= start;
    const end = Date.parse(b.at);
    const mode = modeBetween(activity, b);
    const caseId = caseWork(activity, mode, reporting);
    const sleepMs = b.kind === "sleep" && Number.isFinite(b.sleepMs) ? Math.max(0, b.sleepMs!) : 0;
    const asleep = Math.max(start, end - sleepMs);
    addSpan(spans, { start, end: asleep, mode, caseId });
    addSpan(spans, { start: asleep, end, mode: "sleep" });
    // The band shows backlog availability, not the accounting of waiting time.
    if (backlogStart !== undefined && mode !== "gap") addSpan(backlogWait, { start, end, mode: "waiting" });
  }
  return { spans, backlogWait, backlogStart };
}

function axis(start: number, end: number, position: (time: number) => number): Position[] {
  const ticks: Position[] = [];
  const step = Math.max(1, Math.ceil((end - start) / (12 * hour))) * hour;
  let next = Math.ceil(start / minute) * minute;
  while (next <= end) {
    // Use the offset at each mark, including nights when clocks change.
    if (new Date(next).getMinutes() === 0) {
      ticks.push({ left: position(next), label: clockFormat.format(next) });
      next += step - 59 * minute;
    } else next += minute;
  }
  return ticks.length ? ticks : [{ left: 0, label: clockFormat.format(start) }];
}

function markers(events: readonly RunEvent[], supervisor: readonly SupervisorEntry[], position: (time: number) => number): ReportTimeline["marks"] {
  let activity: RunEvent | undefined;
  return events.flatMap((event, i) => {
    const lastActivity = activity;
    if (event.kind !== "sleep") activity = event;
    const time = Date.parse(event.at);
    const mark = (at: number, kind: "stop" | "restart", label: string) => ({ left: position(at), kind, label: `${clockFormat.format(at)} · ${label}` });
    if (event.kind === "stop") return [mark(time, "stop", "Stopped")];
    if (event.kind !== "restart") return [];
    const previous = events[i - 1];
    const restart = { ...mark(time, "restart", "Started again"), ...restartRecovery(events, i, lastActivity, supervisor) };
    return previous && previous.kind !== "stop"
      ? [mark(Date.parse(previous.at), "stop", "Last activity before the stop"), restart] : [restart];
  });
}

interface SupervisorEntry { at: string; message: string }

function crashMarks(entries: readonly SupervisorEntry[], start: number, end: number, position: (time: number) => number): ReportTimeline["marks"] {
  return entries.flatMap(({ at, message }) => {
    const time = Date.parse(at);
    if (!(time >= start && time <= end) || !/^The night (?:was stopped with |exited with code [1-9])/u.test(message)) return [];
    return [{ left: position(time), kind: "stop", label: reportSupervisorLine(at, message) }];
  });
}

export function buildTimeline(events: readonly RunEvent[], supervisor: readonly SupervisorEntry[] = []): ReportTimeline {
  const { spans, backlogWait, backlogStart } = spansOf(events);
  const times = events.map(({ at }) => Date.parse(at));
  const start = times.reduce((a, b) => Math.min(a, b), Infinity);
  const end = times.reduce((a, b) => Math.max(a, b), -Infinity);
  const position = (time: number) => (time - start) / Math.max(1, end - start) * 100;
  const totals = { work: 0, waiting: 0, gap: 0, sleep: 0 };
  const cases = new Map<string, Bar[]>();
  const bar = ({ start, end }: Span): Bar => ({ left: position(start), width: position(end) - position(start),
    label: `${clockFormat.format(start)}–${clockFormat.format(end)} (${duration(end - start)})` });
  for (const span of spans) {
    totals[span.mode] += span.end - span.start;
    if (!span.caseId) continue;
    const bars = cases.get(span.caseId) ?? [];
    bars.push(bar(span));
    cases.set(span.caseId, bars);
  }
  const marks = [...crashMarks(supervisor, start, end, position), ...markers(events, supervisor, position)]
    .sort((a, b) => a.left - b.left);
  const finalBacklog = backlogStart !== undefined && backlogWait.at(-1)?.end === end ? {
    range: `${clockFormat.format(backlogStart)}–${clockFormat.format(end)}`,
    restarted: marks.some(({ kind, left }) => kind === "restart" && left > position(backlogStart)),
  } : undefined;
  return { zone, ticks: times.length ? axis(start, end, position) : [], cases, idle: backlogWait.map(bar), finalBacklog, marks, ...totals };
}
