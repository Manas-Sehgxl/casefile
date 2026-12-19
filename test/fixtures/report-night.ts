import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Outcome } from "../../src/case-state.ts";
import { appendLine, writeJson } from "../../src/durable.ts";
import type { HistoryEvent } from "../../src/history.ts";
import type { ReportPaths } from "../../src/report-data.ts";
import type { RunEvent } from "../../src/run-log.ts";

const topics = [
  "The filtered list that crashed", "A disabled function still runs", "The expression that never finished",
  "A field with two names", "A private link with no description", "A formatter that could not start",
  "The slice that lost its first item", "An empty map passed the type check", "A nil pointer in a nested closure",
  "Date comparison changed at midnight", "The integer the checker treated as a float", "An index larger than the list",
  "A built-in that shadowed a user function", "An error without a line number", "The escaped quote that ended a string",
  "A duplicate map key", "A patch that slowed down large lists", "An ambiguous filter on a map",
  "A report that only says ‘it fails’", "A worker that ran out of disk space", "A negative limit was ignored",
  "The missing field on an embedded struct", "The regexp that matched an empty line", "A comparison that overflowed",
  "A trailing comma after the last argument",
];
const results = ["fixed", "fixed", "fix_failed", "reproduction_disputed", "cannot_tell", "error"] as const;
const reasons: Partial<Record<Outcome, string>> = {
  fix_failed: "Two proposed fixes made the expression finish, but both broke the existing tests for nested lists.",
  reproduction_disputed: "The test assumes aliases are available in closures. The report only describes access at the top level.",
  cannot_tell: "The crew could not read the linked issue. The report did not include an expression or an error message.",
  error: "The worker could not start the Go test process after retrying.",
};
const sha = (n: number) => n.toString(16).padStart(40, "a");
const guilty = "bcb2d51" + "a".repeat(33);
const range = Array.from({ length: 32 }, (_, i) => i === 23 ? guilty : sha(i));
const source = `package repro

import (
    "testing"

    "github.com/expr-lang/expr"
)

func TestFilteredList(t *testing.T) {
    p, err := expr.Compile("filter([1, 2, 3], {# > 1})[0]")
    if err != nil { t.Fatal(err) }
    got, err := expr.Run(p, nil)
    if err != nil || got != 2 { t.Fatalf("CASEFILE_BUG: got %v (%v), want 2", got, err) }
}
`;
const failure = "repro_test.go:14: CASEFILE_BUG: the filtered list crashed before returning the first matching item; the expression should have returned the integer 2 without an error";
const output = [
  { Action: "run" }, { Action: "output", Output: failure }, { Action: "fail" },
].map((row) => JSON.stringify({ Package: "repro", Test: "TestFilteredList", ...row })).join("\n");

function searchStep(phase: HistoryEvent["phase"], index: number, verdict: "good" | "bug", remaining: number,
  window?: readonly [string, string], tag?: string): HistoryEvent {
  return { type: "bisect_step", step: index, phase, sha: range[index]!, verdict: { kind: verdict }, remaining, window, tag, cached: false };
}

function evidence(dir: string, log: (minutes: number, event: Partial<RunEvent>) => void, start: number, caseId: string): void {
  const steps = [searchStep("release", 31, "bug", 1, undefined, "v1.18.0"), searchStep("release", 0, "good", 0, undefined, "v1.17.6"),
    searchStep("bisect", 18, "good", 31, [range[1]!, range[31]!]), searchStep("bisect", 25, "bug", 14, [range[18]!, range[31]!]),
    searchStep("bisect", 22, "good", 7, [range[19]!, range[25]!]), searchStep("bisect", 23, "bug", 3, [range[23]!, range[25]!])];
  const reproHash = createHash("sha256").update(source).digest("hex");
  log(start + 4, { caseId, step: "history", range });
  for (const [i, bisect] of steps.entries()) {
    log(start + 5 + i, { caseId, step: "history", bisect });
    appendLine(join(dir, "history.jsonl"), JSON.stringify({ sha: bisect.sha, verdict: bisect.verdict, reproHash }));
  }
}

export function makeReportFixture(root: string, total: 6 | 25): ReportPaths {
  const nightDir = join(root, `${total}-cases`);
  const stateDir = join(nightDir, "state");
  mkdirSync(nightDir);
  const start = new Date(2026, 11, 21, 23).getTime();
  const log = (minutes: number, event: Partial<RunEvent>) => {
    const at = new Date(start + minutes * 60_000).toISOString();
    appendLine(join(nightDir, "events.jsonl"), JSON.stringify({ at, step: "night", activity: "work", message: "Fixture", ...event }));
  };
  let minute = 2;
  log(0, { kind: "start" });
  for (const [i, title] of topics.slice(0, total).entries()) {
    const number = [1000, 841, 1008, 990, 1017, 1002][i] ?? 1020 + i;
    const id = `expr-${number}`;
    const outcome = results[i % results.length]!;
    const dir = join(stateDir, "cases", id);
    mkdirSync(dir, { recursive: true });
    writeJson(join(dir, "case.json"), {
      report: { number, title }, target: { name: "expr", githubRepo: "expr-lang/expr" }, outcome, reason: reasons[outcome],
      ...(outcome === "fixed" ? { pr: { number, repo: "expr-lang/expr", state: "open" } } : {}),
      ...(i === 0 ? {
        history: { kind: "culprit", sha: guilty, authorDate: "2025-09-18T08:42:13+02:00", subject: "Reuse the filter predicate stack", steps: 6 },
        reading: { actual: "Indexing the first item in a filtered list crashes instead of returning a value." }, repro: { source, output },
      } : {}),
    });
    log(minute, { caseId: id, step: "read" });
    if (i === 0) evidence(dir, log, minute, id);
    if (i === 2) {
      log(minute + 5, { kind: "stop" });
      log(minute + 10, { kind: "restart" });
      log(minute + 11, { caseId: id, step: "fix" });
    }
    minute += (total === 6 ? 37 : i === 0 ? 22 : 8) + 3 * (i % 4);
    log(minute - 1, { caseId: id, step: "finish" });
  }
  log(minute, { activity: "waiting" });
  log(480, { kind: "complete" });
  return { nightDir, stateDir };
}
