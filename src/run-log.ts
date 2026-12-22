import { mkdirSync } from "node:fs";
import { pathWithin } from "./night-paths.ts";
import { appendLine, durableWrite, repairJournal } from "./durable.ts";
import type { Step } from "./case-state.ts";
import type { TirionUsage } from "./tirion.ts";
import type { HistoryEvent } from "./history.ts";

export interface CaseEventDetails {
  activity?: "work" | "waiting";
  bisect?: HistoryEvent;
  range?: readonly string[];
  journalOnly?: boolean;
  key?: string;
  hourly?: boolean;
}

export interface RunEvent extends CaseEventDetails {
  at: string;
  caseId?: string;
  step: Step | "night";
  activity: "work" | "waiting";
  message: string;
  call?: { id: string; usage: TirionUsage };
  kind?: "start" | "restart" | "resume" | "stop" | "reporting" | "complete" | "title" | "sleep";
  sleepMs?: number;
  title?: string;
  titleRefused?: boolean;
}

function line(event: RunEvent): string {
  const label = (event.caseId ?? "night").padEnd(15);
  return `${event.at.slice(11, 19)}  ${label} ${event.step.padEnd(10)} ${event.activity.padEnd(7)} ${event.message}`;
}

function safe(message: string): string {
  return message.replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/(?:\/home\/|\/Users\/|\/root\/)[^\s'"`]+/g, "[path]").slice(0, 800);
}

export class RunLog {
  readonly last?: RunEvent;
  readonly reporting: boolean;
  private readonly path: string;
  private readonly human: string;
  private readonly clock: () => number;
  private readonly observer?: (event: RunEvent) => void;
  private readonly counts = new Map<string, TirionUsage>();
  private readonly calls = new Set<string>();
  private readonly keys = new Set<string>();
  private readonly hourly = new Map<string, number>();
  readonly unavailable = new Map<string, number>();

  constructor(dir: string, clock: () => number = Date.now, observer?: (event: RunEvent) => void) {
    this.path = pathWithin(dir, "events.jsonl");
    this.human = pathWithin(dir, "night.log");
    this.observer = observer;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.clock = clock;
    const events = repairJournal(this.path) as RunEvent[];
    this.last = events.at(-1);
    this.reporting = events.some(({ kind }) => kind === "reporting");
    const lines = events.filter(({ journalOnly }) => !journalOnly).map(line);
    durableWrite(this.human, lines.length ? `${lines.join("\n")}\n` : "");
    for (const event of events) {
      if (event.caseId && event.call) this.count(event.caseId, event.call);
      this.record(event);
    }
  }

  event(event: Omit<RunEvent, "at">, at = this.clock()): void {
    const key = event.key && `${event.caseId}/${event.key}`;
    if (key && this.keys.has(key)) return;
    if (event.hourly && at - (this.hourly.get(event.caseId!) ?? -Infinity) < 3_600_000) return;
    const entry = { ...event, at: new Date(at).toISOString(), message: safe(event.message) };
    appendLine(this.path, JSON.stringify(entry));
    this.record(entry);
    if (!entry.journalOnly) appendLine(this.human, line(entry));
    this.observer?.(entry);
  }

  private record({ at, caseId, key, hourly, message }: RunEvent): void {
    if (!caseId) return;
    if (key) this.keys.add(`${caseId}/${key}`);
    if (hourly) this.hourly.set(caseId, Date.parse(at));
    if (message.startsWith("Outcome: gate_unavailable.")) this.unavailable.set(caseId, Date.parse(at));
    else if (message.startsWith("Outcome: ")) this.unavailable.delete(caseId);
  }

  tokens(caseId: string, step: Step, id: string, usage: TirionUsage): void {
    if (this.calls.has(`${caseId}/${id}`)) return;
    this.event({ caseId, step, activity: "work", message: `Model ${id}: ${this.format(usage)}.`, call: { id, usage } });
    this.count(caseId, { id, usage });
  }

  total(caseId?: string): string { return this.format(this.counts.get(caseId ?? "") ?? {}); }

  private format(usage: TirionUsage): string {
    return `${usage.inputTokens ?? 0} input, ${usage.outputTokens ?? 0} output (${usage.reasoningTokens ?? 0} reasoning)`;
  }

  private count(caseId: string, call: NonNullable<RunEvent["call"]>): void {
    this.calls.add(`${caseId}/${call.id}`);
    for (const key of [caseId, ""]) {
      const counts = this.counts.get(key) ?? {};
      for (const field of ["inputTokens", "outputTokens", "reasoningTokens"] as const) {
        counts[field] = (counts[field] ?? 0) + (call.usage[field] ?? 0);
      }
      this.counts.set(key, counts);
    }
  }
}
