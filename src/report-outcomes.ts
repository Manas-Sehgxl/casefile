import type { ReportCase } from "./report-cases.ts";
import type { ReportData } from "./report-data.ts";
import { gateRejected } from "./report-sbar.ts";

export const outcomeLabels = {
  fixed: "Fixed", waiting: "Waiting for SonarQube", rejected: "Rejected by SonarQube",
  gate: "Not fixed", thin: "Too few details", unreproduced: "Couldn’t reproduce",
  disputed: "Disputed", refusal: "Refused", error: "Error", unknown: "Outcome unknown",
} as const;

export type OutcomeGroup = keyof typeof outcomeLabels;
export type CrewResult = Pick<ReportCase, "refused" | "checks" | "step"> & { outcome?: string };

export function waitingForGate({ outcome }: Pick<CrewResult, "outcome">): boolean {
  return outcome === "gate_unavailable" || outcome === "fix_unchecked";
}

export function outcomeGroup(row: CrewResult): OutcomeGroup {
  if (row.refused) return "refusal";
  if (waitingForGate(row)) return "waiting";
  switch (row.outcome) {
    case "fixed": return "fixed";
    case "fix_failed": return gateRejected(row) ? "rejected" : "gate";
    case "cannot_tell": return "thin";
    case "not_reproduced": return "unreproduced";
    case "reproduction_disputed": return "disputed";
    case "error": return "error";
    default: return "unknown";
  }
}

export function reportHeadline(data: ReportData): string {
  return (data.score && data.scoredHeadline) || data.headline;
}

export function reportIntro(data: ReportData): string[] {
  const stillAtLarge = data.cold.filter((row) => !waitingForGate(row)).length;
  if (data.score || stillAtLarge === data.cold.length || !stillAtLarge) return data.intro;
  return [...data.intro, `${stillAtLarge} ${stillAtLarge === 1 ? "case" : "cases"} still at large.`];
}

export function reviewNote(rows: readonly ReportCase[]): string {
  if (!rows.length) return "";
  const passed = rows.filter(({ outcome }) => outcome === "fixed").length;
  if (passed === rows.length) return "These fixes passed the crew's checks. Checks do not prove a fix is what the maintainers would do, so review each one.";
  const waiting = rows.filter(waitingForGate).length;
  return `${passed} passed SonarQube. ${waiting} ${waiting === 1 ? "is" : "are"} still waiting for SonarQube.`;
}
