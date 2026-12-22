import type { RunEvent } from "./run-log.ts";

export type ReportStep = "read" | "reproduce" | "challenge" | "history" | "fix" | "verify" | "gate";
export interface ReportStepSpan { caseId: string; step: ReportStep; start: number; end: number }
export interface ReportCrash { at: number; recoverySeconds?: number }
export interface ReportStepTimes {
  spans: ReportStepSpan[];
  outcomes: { caseId: string; at: number }[];
  nightStart?: number;
  nightEnd?: number;
  lastCaseEnd?: number;
  crash?: ReportCrash;
}
interface SupervisorEntry { at: string; message: string }

const reportSteps = new Set<ReportStep>(["read", "reproduce", "challenge", "history", "fix", "verify", "gate"]);
const outcomeMessage = (message: unknown): message is string => typeof message === "string" && message.startsWith("Outcome: ");
const timestamp = (at: string) => Date.parse(at);

function endSpan(open: Map<string, ReportStepSpan>, caseId: string, at: number): void {
  const span = open.get(caseId);
  if (span) span.end = Math.max(span.start, at);
  open.delete(caseId);
}

function nextCrash(entries: readonly SupervisorEntry[], events: readonly RunEvent[]): ReportCrash | undefined {
  const stopped = entries.find(({ message }) => message.startsWith("The night was stopped with "));
  if (!stopped) return;
  const at = timestamp(stopped.at);
  if (!Number.isFinite(at)) return;
  const loggedRestart = entries.find(({ at: time, message }) => timestamp(time) > at && message.startsWith("Started again"));
  const restart = loggedRestart ? timestamp(loggedRestart.at)
    : events.find(({ at: time, kind }) => kind === "restart" && timestamp(time) > at)?.at;
  const restartAt = typeof restart === "string" ? timestamp(restart) : restart;
  const recovery = restartAt === undefined ? undefined : Math.round((restartAt - at) / 1000);
  return { at, recoverySeconds: recovery };
}

interface BuildState {
  spans: ReportStepSpan[];
  outcomes: ReportStepTimes["outcomes"];
  open: Map<string, ReportStepSpan>;
  lastOwnEvent: Map<string, number>;
  ended: Set<string>;
  previous?: number;
  lastCaseEnd?: number;
}

function closeOtherCases(state: BuildState, caseId: string, at: number): void {
  for (const otherId of state.open.keys()) {
    if (otherId !== caseId) endSpan(state.open, otherId, state.lastOwnEvent.get(otherId) ?? state.previous ?? at);
  }
  state.ended.delete(caseId);
}

function recordOutcome(state: BuildState, caseId: string, at: number): void {
  endSpan(state.open, caseId, at);
  state.outcomes.push({ caseId, at });
  state.ended.add(caseId);
  state.lastOwnEvent.set(caseId, at);
  state.lastCaseEnd = at;
}

function updateStep(state: BuildState, event: RunEvent, at: number): void {
  const caseId = event.caseId!;
  const current = state.open.get(caseId);
  if (current && current.step !== event.step) endSpan(state.open, caseId, at);
  if (reportSteps.has(event.step as ReportStep)) {
    const span = state.open.get(caseId);
    if (span) span.end = at;
    else {
      const next = { caseId, step: event.step as ReportStep, start: at, end: at };
      state.spans.push(next);
      state.open.set(caseId, next);
    }
  }
  state.lastOwnEvent.set(caseId, at);
}

function processEvent(event: RunEvent, state: BuildState): void {
  const at = timestamp(event.at);
  if (!Number.isFinite(at)) return;
  if (event.kind === "restart") {
    for (const caseId of state.open.keys()) endSpan(state.open, caseId, state.previous ?? at);
    state.previous = at;
    return;
  }
  const caseId = event.caseId;
  if (caseId && event.step === "read" && event.message === "Started.") closeOtherCases(state, caseId, at);
  if (caseId && outcomeMessage(event.message)) {
    recordOutcome(state, caseId, at);
    state.previous = at;
    return;
  }
  if (caseId && state.ended.has(caseId)) { state.previous = at; return; }
  if (caseId) updateStep(state, event, at);
  state.previous = at;
}

export function buildReportSteps(events: readonly RunEvent[], supervisor: readonly SupervisorEntry[] = []): ReportStepTimes {
  const state: BuildState = {
    spans: [], outcomes: [], open: new Map(), lastOwnEvent: new Map(), ended: new Set(),
    previous: events[0] ? timestamp(events[0].at) : undefined,
  };
  for (const event of events) processEvent(event, state);
  for (const caseId of state.open.keys()) endSpan(state.open, caseId, state.lastOwnEvent.get(caseId) ?? state.previous ?? 0);
  const start = events[0] ? timestamp(events[0].at) : undefined;
  const finish = events.at(-1) ? timestamp(events.at(-1)!.at) : undefined;
  const crash = nextCrash(supervisor, events);
  return {
    spans: state.spans,
    outcomes: state.outcomes,
    ...(Number.isFinite(start) && { nightStart: start }),
    ...(Number.isFinite(finish) && { nightEnd: finish }),
    ...(state.lastCaseEnd !== undefined && { lastCaseEnd: state.lastCaseEnd }),
    ...(crash && { crash }),
  };
}
