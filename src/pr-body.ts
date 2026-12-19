import { checkSha, neutraliseGitHub, oneLine } from "./publish-values.ts";
import { unknownHistory } from "./history.ts";
import type { GateResult } from "./sonar.ts";

export interface PrBodyOptions {
  report: { reference: string; summary: string };
  failure: string;
  origin: { kind: "commit"; sha: string; summary?: string } | { kind: "always-broken" } | { kind: "unknown" }
    | { kind: "history_unknown"; untestableReleases: number };
  changes: string;
  tests: readonly { name: string; status: "passed" | "failed" | "not-run"; detail?: string }[];
  gate: GateResult;
  attempts: readonly string[];
}

function inline(text: string): string {
  return oneLine(text).replace(/[\\`*_{}\[\]()<>|!~]/g, "\\$&");
}

function list(items: readonly string[], empty: string): string {
  if (!items.length) return empty;
  const shown = items.slice(0, 5).map((item) => `- ${item}`);
  if (items.length > shown.length) shown.push(`- ${items.length - shown.length} more.`);
  return shown.join("\n");
}

function describeOrigin(origin: PrBodyOptions["origin"]): string {
  if (origin.kind === "always-broken") return "Always broken";
  if (origin.kind === "history_unknown") return unknownHistory(origin.untestableReleases);
  if (origin.kind === "unknown") return "Not established";
  checkSha(origin.sha);
  return origin.sha + (origin.summary ? ` — ${inline(origin.summary)}` : "");
}

function describeGate(gate: GateResult): string {
  if (gate.status === "unavailable") return `unavailable — ${inline(gate.reason)}`;
  const failed = gate.conditions.filter((condition) => condition.status === "ERROR").length;
  return `${gate.status} (${failed} failed conditions, ${gate.issues.length} reported issues)`;
}

export function buildPrBody({ report, failure, origin, changes, tests, gate, attempts }: PrBodyOptions): string {
  const testResults = tests.map(({ name, status, detail }) => `${inline(name)}: ${status}${detail ? ` — ${inline(detail)}` : ""}`);
  return neutraliseGitHub([
    "Made by an automated crew. Needs human review.",
    `Report: ${inline(report.reference)} — ${inline(report.summary)}`,
    `Failing test: ${inline(failure)}`,
    `Guilty commit: ${describeOrigin(origin)}`,
    `Changes: ${inline(changes)}`,
    `Tests:\n${list(testResults, "No test results recorded.")}`,
    `Quality gate: ${describeGate(gate)}`,
    `Attempts (${attempts.length}):\n${list(attempts.map(inline), "No attempts recorded.")}`,
  ].join("\n\n"));
}
