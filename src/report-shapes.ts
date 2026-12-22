import type { ReportCase } from "./report-cases.ts";
import type { ScoreResult } from "./score-data.ts";
import { outcomeGroup, outcomeLabels } from "./report-outcomes.ts";
import type { CrewResult } from "./report-outcomes.ts";

export const groups = ["match", "more", "wrong", "nocmp", "fixed", "waiting", "rejected", "gate", "thin", "refused",
  "refusal", "error", "unreproduced", "disputed", "unknown"] as const;
export type Group = typeof groups[number];

export const groupLabels: Record<Group, string> = {
  ...outcomeLabels,
  match: "Matches the maintainers", more: "Partly matches", wrong: "Wrong", nocmp: "Can’t compare",
  refused: "Stopped by an error or provider refusal",
};

export function caseGroup(row: CrewResult, result?: ScoreResult, scored = result !== undefined): Group {
  if (!scored) return outcomeGroup(row);
  if (row.refused || row.outcome === "error") return "refused";
  if (row.outcome === "cannot_tell" || result === "right to decline" || result === "should have declined") return "thin";
  if (row.outcome === "fix_failed" || result === "no fix") return "gate";
  switch (result) {
    case "matches": return "match";
    case "fixes the report, differs from the maintainers": return "more";
    case "wrong": return "wrong";
    case "cannot compare": return "nocmp";
    default: return outcomeGroup(row);
  }
}

export function caseGroupLabel(row: ReportCase, group: Group): string {
  if (group === "refused" && row.refused) return "Refused by the provider";
  if (group === "refused") return "Stopped by an error";
  return groupLabels[group];
}

export function shape(group: Group, size: "tile" | "m" = "m", index = 0): string {
  const rotation = `transform="rotate(${90 * (index % 4)} 50 50)"`;
  const artwork: Record<Group, string> = {
    match: '<circle cx="50" cy="50" r="46" class="y"/>',
    more: `<path d="M4 50a46 46 0 0 1 92 0z" class="b" ${rotation}/><path d="M4 50a46 46 0 0 0 92 0z" class="dim-blue" ${rotation}/>`,
    wrong: '<path d="M4 4h92v92H4zM26 50a24 24 0 1 0 48 0 24 24 0 1 0-48 0" fill-rule="evenodd" class="r"/>',
    nocmp: `<path d="M4 4h92v92A92 92 0 0 1 4 4z" class="c" ${rotation}/>`,
    fixed: '<path d="M8 52l12-12 20 20 40-40 12 12-52 52z" class="y"/>',
    waiting: '<path d="M20 8h60L58 50l22 42H20l22-42z" class="b"/>',
    rejected: '<path d="M50 6L96 94H4z M45 38h10v24H45z M45 70h10v10H45z" fill-rule="evenodd" class="r"/>',
    gate: '<path d="M50 6L96 94H4z" class="r"/>',
    thin: '<circle cx="50" cy="50" r="14" class="c"/>',
    refused: '<rect x="6" y="6" width="88" height="88" class="o"/>',
    refusal: '<path d="M28 6h44l22 22v44L72 94H28L6 72V28z" class="o"/>',
    error: '<path d="M16 26l10-10 24 24 24-24 10 10-24 24 24 24-10 10-24-24-24 24-10-10 24-24z" class="r"/>',
    unreproduced: '<circle cx="50" cy="50" r="34" class="o"/>',
    disputed: '<path d="M50 6l44 44-44 44L6 50z" class="b"/>',
    unknown: '<path d="M12 50h76" class="o"/>',
  };
  return `<svg class="${size} ${group}" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" class="tile-bg"/>${artwork[group]}</svg>`;
}
