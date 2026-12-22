import type { CaseState } from "./case-state.ts";
import type { Challenge } from "./crew-agents.ts";
import type { RunEvent } from "./run-log.ts";

export interface ReportChecks {
  reproduced: boolean;
  reproductionChecked: boolean;
  skeptic?: Challenge["verdict"];
  local?: "passed" | "test failures" | "vet findings" | "reproduction failed" | "incomplete";
  gate?: { result: "passed" | "failed" | "unavailable"; attempts?: number; rechecked: boolean; lastFailure?: string };
}

type GateVerdict = NonNullable<ReportChecks["gate"]>["result"];

function recheckResult(message: string): GateVerdict | undefined {
  if (message.startsWith("Gate failed on recheck: ") || message.startsWith("Gate recheck: failed.")) return "failed";
  if (message === "Gate recheck: unavailable.") return "unavailable";
  if (message === "Gate recheck: passed.") return "passed";
}

function gateJournal(events: readonly RunEvent[]) {
  const attempts = new Set<string>();
  let recheck: GateVerdict | undefined;
  let lastResult: GateVerdict | undefined;
  let lastFailure: string | undefined;
  for (const { message, step } of events) {
    if (step !== "gate" || typeof message !== "string") continue;
    const attempt = /^Attempt ([1-3]): (?:(passed|unavailable)\.|failed\.(?: Gate failed: ([\s\S]+))?)$/u.exec(message);
    if (attempt) {
      attempts.add(attempt[1]!);
      lastResult = attempt[2] === "passed" ? "passed" : attempt[2] === "unavailable" ? "unavailable" : "failed";
    }
    const checked = recheckResult(message);
    if (checked) recheck = lastResult = checked;
    const finding = attempt?.[3] ?? /^(?:Gate failed on recheck: |Gate recheck: failed\. Gate failed: )([\s\S]+)$/u.exec(message)?.[1];
    lastFailure = finding?.trim() || lastFailure;
  }
  return { attempts: attempts.size, lastResult, recheck, lastFailure };
}

function gateResult(state: CaseState | undefined, events: readonly RunEvent[]): ReportChecks["gate"] {
  const { attempts, lastResult, recheck, lastFailure } = gateJournal(events);
  const failed = state?.gateFailures?.length ?? 0;
  const outcome = state?.outcome;
  const result = outcome === "fixed" ? "passed" : outcome === "gate_unavailable" ? "unavailable"
    : lastResult ?? (state?.gatePassed ? "passed" : failed ? "failed" : undefined);
  if (!result) return;
  const count = attempts || failed + Number(result !== "failed" || recheck !== undefined);
  return { result, attempts: count || undefined, rechecked: recheck !== undefined, lastFailure: lastFailure ?? state?.gateFailures?.at(-1) };
}

function skepticVerdict(state: CaseState | undefined, events: readonly RunEvent[], localPassed: boolean): ReportChecks["skeptic"] {
  if (state?.accepted || state?.history || localPassed) return "same_bug";
  const last = events.findLast(({ step, message }) => step === "challenge" &&
    (message === "same_bug" || message === "different_bug" || message === "unsure"))?.message;
  if (last === "same_bug" || last === "different_bug" || last === "unsure") return last;
}

function localResult(state: CaseState | undefined, events: readonly RunEvent[]): ReportChecks["local"] {
  const message = events.findLast(({ step, message }) => step === "verify" && typeof message === "string" && /^Attempt [1-3]: /u.test(message))?.message;
  if (state?.verified || /^Attempt [1-3]: passed\.$/u.test(message ?? "")) return "passed";
  const reason = message?.replace(/^Attempt [1-3]: /u, "") ?? state?.reason ?? "";
  if (reason.startsWith("New test failures:")) return "test failures";
  if (reason.startsWith("New go vet findings:")) return "vet findings";
  if (reason.startsWith("Fixed reproduction check ")) return "reproduction failed";
  if (reason === "Full test suite did not complete with usable output." || message) return "incomplete";
}

export function reportChecks(state: CaseState | undefined, events: readonly RunEvent[]): ReportChecks {
  const gate = gateResult(state, events);
  const local = state?.outcome === "fixed" || state?.outcome === "fix_unchecked" ? "passed"
    : localResult(state, events) ?? (gate ? "passed" : undefined);
  const skeptic = skepticVerdict(state, events, local === "passed");
  return { gate, local, skeptic, reproduced: Boolean(state?.repro || skeptic || local), reproductionChecked: state?.reproChecked === true };
}
