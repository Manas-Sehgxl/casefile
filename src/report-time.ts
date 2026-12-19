import type { RunEvent } from "./run-log.ts";

const hour = 3_600_000;
const fmtTime = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function duration(ms: number): string {
  if (ms > 0 && ms < 1000) return "less than 1 s";
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours && `${hours} h`, minutes && `${minutes} min`, `${seconds % 60} s`].filter(Boolean).join(" ");
}

type Mode = "work" | "waiting" | "gap";
interface Span { start: number; end: number; mode: Mode; caseId?: string }
interface HourSpan { label: string; mode: Mode; width: number; left: number }
export interface ReportHour { label: string; segments: HourSpan[] }
export interface ReportTimeline {
  status: string;
  hours: ReportHour[];
  marks: string[];
  work?: number;
  waiting?: number;
  gap: number;
  note: string;
}

function modeBetween(a: RunEvent, b: RunEvent): Mode {
  if (a.kind === "stop" || a.kind === "complete" || b.kind === "restart") return "gap";
  return a.activity;
}

function spansOf(events: readonly RunEvent[]): Span[] {
  const spans: Span[] = [];
  for (let i = 1; i < events.length; i++) {
    const a = events[i - 1]!;
    const b = events[i]!;
    const start = Date.parse(a.at);
    const end = Date.parse(b.at);
    if (end <= start) continue;
    const mode = modeBetween(a, b);
    const caseId = mode === "gap" ? undefined : a.caseId;
    const last = spans.at(-1);
    if (last?.end === start && last.mode === mode && last.caseId === caseId) last.end = end;
    else spans.push({ start, end, mode, caseId });
  }
  return spans;
}

const labelOf: Record<Mode, string> = { work: "Work", waiting: "Waiting", gap: "Untracked" };

function addSpan(hours: Map<number, ReportHour>, span: Span, base: number, end: number, limit: number): void {
  const entry = hours.get(base) ?? { label: `${fmtTime.format(base)}–${fmtTime.format(limit)} UTC`, segments: [] };
  const label = `${fmtTime.format(span.start)}–${fmtTime.format(end)} · ${labelOf[span.mode]}${span.caseId ? ` · ${span.caseId}` : ""} · ${duration(end - span.start)}`;
  entry.segments.push({ label, mode: span.mode, width: (end - span.start) / (limit - base) * 100, left: (span.start - base) / (limit - base) * 100 });
  hours.set(base, entry);
}

function splitHours(spans: Span[]): ReportHour[] {
  const hours = new Map<number, ReportHour>();
  for (const span of spans) {
    let start = span.start;
    while (start < span.end) {
      const base = Math.floor(start / hour) * hour;
      const last = Math.floor(span.end / hour) * hour;
      const limit = start === base && last - base > 24 * hour ? last : base + hour;
      const end = Math.min(limit, span.end);
      addSpan(hours, { ...span, start }, base, end, limit);
      if (limit - base > hour) hours.get(base)!.label = `${new Date(base).toISOString()} – ${new Date(limit).toISOString()}`;
      start = end;
    }
  }
  return [...hours.values()];
}

function markers(events: readonly RunEvent[]): string[] {
  return events.flatMap((event, i) => {
    const at = fmtTime.format(Date.parse(event.at));
    if (event.kind === "stop") return [`${at} UTC: The process stopped.`];
    if (event.kind !== "restart") return [];
    const previous = events[i - 1];
    const restart = `${at} UTC: The process started again.`;
    if (!previous || previous.kind === "stop") return [restart];
    return [`${fmtTime.format(Date.parse(previous.at))} UTC: Last event before an unrecorded stop.`, restart];
  });
}

export function buildTimeline(events: readonly RunEvent[]): ReportTimeline {
  const spans = spansOf(events);
  const totals = { work: 0, waiting: 0, gap: 0 };
  for (const { start, end, mode } of spans) totals[mode] += end - start;
  return { status: events.at(-1)?.kind === "complete" ? "The night finished." : "No completion was recorded.",
    hours: splitHours(spans), marks: markers(events), gap: totals.gap,
    work: spans.length ? totals.work : undefined, waiting: spans.length ? totals.waiting : undefined,
    note: "Times come from logged intervals. Gaps before restarts do not count as work or waiting." };
}
