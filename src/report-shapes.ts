import type { ReportCase } from "./report-cases.ts";
import type { ScoreResult } from "./score-data.ts";

export const groups = ["match", "more", "wrong", "nocmp", "gate", "thin", "refused"] as const;
export type Group = typeof groups[number];

export const groupLabels: Record<Group, string> = {
  match: "Matches the maintainers", more: "Partly matches", wrong: "Wrong", nocmp: "Can’t compare",
  gate: "Not fixed", thin: "Too few details", refused: "Stopped by an error or provider refusal",
};

export function caseGroup(row: { outcome?: string; refused?: boolean }, result?: ScoreResult): Group {
  if (row.refused || row.outcome === "error") return "refused";
  if (row.outcome === "cannot_tell" || result === "right to decline") return "thin";
  if (row.outcome === "fix_failed") return "gate";
  switch (result) {
    case "matches": return "match";
    case "fixes the report, differs from the maintainers": return "more";
    case "wrong": return "wrong";
    default: return "nocmp";
  }
}

export function caseGroupLabel(row: ReportCase, group: Group): string {
  if (row.refused) return "Refused by the provider";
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
    gate: '<path d="M50 6L96 94H4z" class="r"/>',
    thin: '<circle cx="50" cy="50" r="14" class="c"/>',
    refused: '<rect x="6" y="6" width="88" height="88" class="o"/>',
  };
  return `<svg class="${size} ${group}" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" class="tile-bg"/>${artwork[group]}</svg>`;
}
