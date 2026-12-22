import type { RunEvent } from "./run-log.ts";

const steps = new Set(["read", "reproduce", "challenge", "history", "fix", "verify", "gate", "finish"]);
const outcomes: Readonly<Record<string, string>> = {
  fixed: "fixed", fix_unchecked: "waiting for SonarQube", gate_unavailable: "waiting for SonarQube",
  fix_failed: "not fixed", cannot_tell: "too few details", not_reproduced: "couldn’t reproduce",
  reproduction_disputed: "disputed", error: "error",
};

function finished(events: readonly RunEvent[], start: number, id: string): string | undefined {
  for (let i = start; i < events.length; i++) {
    const event = events[i]!;
    if (event.kind === "restart" || event.kind === "complete") break;
    if (event.caseId !== id || typeof event.message !== "string") continue;
    const outcome = /^Outcome: ([a-z_]+)\.(?: |$)/u.exec(event.message)?.[1];
    if (outcome && Object.hasOwn(outcomes, outcome)) return outcomes[outcome];
  }
}

export interface RestartRecovery { recovery: string; resumeIndex?: number }
interface SupervisorEntry { at: string; message: string }

function stopVerb(entries: readonly SupervisorEntry[], lastActivity: RunEvent, restart: RunEvent): string {
  const from = Date.parse(lastActivity.at);
  const to = Date.parse(restart.at);
  const exit = entries.findLast(({ at, message }) => Date.parse(at) >= from && Date.parse(at) <= to &&
    /^The night (?:exited with code |was stopped with )/u.test(message));
  return !exit || exit.message.startsWith("The night was stopped with SIGKILL") ? "Killed" : "Stopped";
}

export function restartRecovery(events: readonly RunEvent[], index: number, lastActivity: RunEvent | undefined,
  supervisor: readonly SupervisorEntry[]): RestartRecovery | undefined {
  if (!lastActivity || lastActivity.kind === "stop" || lastActivity.kind === "complete") return;
  const stopped = stopVerb(supervisor, lastActivity, events[index]!);
  if (lastActivity.activity === "waiting") return { recovery: `${stopped} while the crew was waiting. The crew started again.` };
  const resume = events[index + 1];
  if (resume?.kind !== "resume" || !resume.caseId || !steps.has(resume.step)) return;
  const result = finished(events, index + 2, resume.caseId);
  const finish = result ? ` and finished: ${result}.` : ", but no later outcome was recorded.";
  return { recovery: `${stopped} while ${resume.caseId} was at ${resume.step}. It carried on from there${finish}`, resumeIndex: index + 1 };
}
