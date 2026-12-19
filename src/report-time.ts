import type { RunEvent } from "./run-log.ts";

const hour = 3_600_000;
const minute = 60_000;
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const zone = clock.resolvedOptions().timeZone;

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
  marks: (Position & { kind: "stop" | "restart" })[];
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

function spansOf(events: readonly RunEvent[]): Span[] {
  const spans: Span[] = [];
  let activity = events[0];
  for (let i = 1; activity && i < events.length; i++) {
    const a = events[i - 1]!;
    const b = events[i]!;
    if (a.kind !== "sleep") activity = a;
    const start = Date.parse(a.at);
    const end = Date.parse(b.at);
    const mode = modeBetween(activity, b);
    const caseId = mode === "work" && activity.kind !== "title" ? activity.caseId : undefined;
    const sleepMs = b.kind === "sleep" && Number.isFinite(b.sleepMs) ? Math.max(0, b.sleepMs!) : 0;
    const asleep = Math.max(start, end - sleepMs);
    addSpan(spans, { start, end: asleep, mode, caseId });
    addSpan(spans, { start: asleep, end, mode: "sleep" });
  }
  return spans;
}

function axis(start: number, end: number, position: (time: number) => number): Position[] {
  const ticks: Position[] = [];
  const step = Math.max(1, Math.ceil((end - start) / (12 * hour))) * hour;
  let next = Math.ceil(start / minute) * minute;
  while (next <= end) {
    // Use the offset at each mark, including nights when clocks change.
    if (new Date(next).getMinutes() === 0) {
      ticks.push({ left: position(next), label: clock.format(next) });
      next += step - 59 * minute;
    } else next += minute;
  }
  return ticks.length ? ticks : [{ left: 0, label: clock.format(start) }];
}

function markers(events: readonly RunEvent[], position: (time: number) => number): ReportTimeline["marks"] {
  return events.flatMap((event, i) => {
    const time = Date.parse(event.at);
    const mark = (at: number, kind: "stop" | "restart", label: string) => ({ left: position(at), kind, label: `${clock.format(at)} · ${label}` });
    if (event.kind === "stop") return [mark(time, "stop", "Stopped")];
    if (event.kind !== "restart") return [];
    const previous = events[i - 1];
    const restart = mark(time, "restart", "Started again");
    return previous && previous.kind !== "stop"
      ? [mark(Date.parse(previous.at), "stop", "Last activity before the stop"), restart] : [restart];
  });
}

export function buildTimeline(events: readonly RunEvent[]): ReportTimeline {
  const spans = spansOf(events);
  const times = events.map(({ at }) => Date.parse(at));
  const start = times.reduce((a, b) => Math.min(a, b), Infinity);
  const end = times.reduce((a, b) => Math.max(a, b), -Infinity);
  const position = (time: number) => (time - start) / Math.max(1, end - start) * 100;
  const totals = { work: 0, waiting: 0, gap: 0, sleep: 0 };
  const cases = new Map<string, Bar[]>();
  const idle: Bar[] = [];
  for (const span of spans) {
    totals[span.mode] += span.end - span.start;
    const bar = { left: position(span.start), width: position(span.end) - position(span.start),
      label: `${clock.format(span.start)}–${clock.format(span.end)} (${duration(span.end - span.start)})` };
    if (span.mode === "waiting") idle.push(bar);
    if (!span.caseId) continue;
    const bars = cases.get(span.caseId) ?? [];
    bars.push(bar);
    cases.set(span.caseId, bars);
  }
  return { zone, ticks: times.length ? axis(start, end, position) : [], cases, idle, marks: markers(events, position), ...totals };
}
