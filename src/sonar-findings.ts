import { oneLine } from "./publish-values.ts";
import type { GateCondition, GateResult, SonarIssue } from "./sonar.ts";
import { decimal, placeLimit } from "./sonar-locations.ts";

function failedConditions(result: Exclude<GateResult, { status: "unavailable" }>): GateCondition[] {
  return result.conditions.filter(({ status }) => status === "ERROR").slice(0, 10);
}

function conditionText(row: GateCondition): string {
  const values = [row.actualValue, row.comparator, row.errorThreshold].filter(Boolean).join(" ");
  return `${oneLine(row.metricKey ?? "Unknown metric")}${values ? `: ${oneLine(values)}` : ""}`;
}

function issueText(row: SonarIssue): string {
  return `${oneLine(row.path ?? "Unknown file")}${row.line ? `:${row.line}` : ""} ${oneLine(row.rule ?? "Unknown rule")}: ${oneLine(row.message ?? "")}`;
}

function firstPlaces(groups: readonly (readonly string[])[]): string[] {
  const shown: string[] = [];
  for (let i = 0; i < placeLimit && shown.length < placeLimit; i++) {
    for (const group of groups) {
      const place = group[i];
      if (place !== undefined) shown.push(`- ${oneLine(place, 700)}`);
      if (shown.length === placeLimit) return shown;
    }
  }
  return shown;
}

export function formatFindings(result: GateResult): string {
  if (result.status === "unavailable") return `Quality gate unavailable: ${oneLine(result.reason)}`;
  const locations = result.status === "failed" ? result.locations ?? [] : [];
  const groups = locations.map(({ places }) => places.map(({ description }) => description));
  const shown = firstPlaces([...groups, result.issues.slice(0, placeLimit).map(issueText)]);
  const remaining = locations.reduce((total, group) => total + group.total, result.issues.length) - shown.length;
  return [`Quality gate ${result.status}.`, ...failedConditions(result).map((row) => `- ${conditionText(row)}`),
    ...shown, ...(remaining > 0 ? [`- and ${remaining} more.`] : [])].join("\n");
}

function shortCondition(row: GateCondition): string {
  const metric = row.metricKey?.replace(/^new_/, "");
  const label = metric === "duplicated_lines_density" ? "duplicated lines" : metric?.replaceAll("_", " ");
  if (label && /duplicated_lines_density|coverage|hotspots_reviewed/.test(metric ?? "")
    && decimal(row.actualValue) !== undefined && decimal(row.errorThreshold) !== undefined) {
    return `${oneLine(label)} ${row.actualValue}% (limit ${row.errorThreshold}%)`;
  }
  return conditionText(row);
}

export function summarizeGateFailure(result: Extract<GateResult, { status: "failed" }>): string {
  const conditions = failedConditions(result);
  const group = result.locations?.find(({ places }) => places.length > 0);
  const condition = conditions.find(({ metricKey }) => metricKey === group?.metric) ?? conditions[0];
  const location = group?.places[0];
  const issue = result.issues.find(({ path }) => path);
  const primary = condition ? shortCondition(condition) : "no condition details";
  const others = conditions.length > 1 ? `; also ${conditions.filter((row) => row !== condition).map(shortCondition).join(", ")}` : "";
  if (location) {
    const scope = group?.metric.includes("security_") ? " (project hotspot, not PR-confirmed)" : "";
    return `${primary}, ${oneLine(location.path)}${location.position ? ` ${location.position}` : ""}${scope}${others}`;
  }
  if (issue?.path) return `${primary}, issue at ${oneLine(issue.path)}${issue.line ? `:${issue.line}` : ""}${others}`;
  return primary + others;
}
