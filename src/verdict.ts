export type Verdict = { kind: "bug" | "good" } | { kind: "untestable"; reason: string };

interface TestRun {
  exitCode: number | null;
  timedOut: boolean;
  output: string;
}

interface TestEvents {
  marker: boolean;
  terminal?: "pass" | "fail" | "skip";
}

type Execution = Map<string, TestEvents>;

function eventFrom(line: string): Record<string, unknown> | undefined {
  if (!line.startsWith("{")) return;
  try {
    const value: unknown = JSON.parse(line);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

function recordEvent(execution: Execution, test: string, event: Record<string, unknown>): void {
  if (event.Action === "run") execution.set(test, { marker: false });
  const state = execution.get(test);
  if (!state) return;
  if (event.Action === "output" && typeof event.Output === "string" && event.Output.includes("CASEFILE_BUG:")) {
    state.marker = true;
  }
  if (event.Action === "pass" || event.Action === "fail" || event.Action === "skip") state.terminal = event.Action;
}

function readEvents(output: string, testName: string): { tests: Execution[]; buildFailed: boolean } {
  const active = new Map<string, Execution>();
  const tests: Execution[] = [];
  let buildFailed = false;
  for (const line of output.split("\n")) {
    const event = eventFrom(line);
    if (!event) continue;
    if (event.Action === "build-fail" || typeof event.FailedBuild === "string") buildFailed = true;
    const { Test: test, Package: pkg } = event;
    if (typeof pkg !== "string" || typeof test !== "string" || (test !== testName && !test.startsWith(`${testName}/`))) continue;
    if (test === testName && event.Action === "run") {
      const execution: Execution = new Map();
      active.set(pkg, execution);
      tests.push(execution);
    }
    const execution = active.get(pkg);
    if (execution) recordEvent(execution, test, event);
  }
  return { tests, buildFailed };
}

function hasBugMarker(execution: Execution, testName: string): boolean {
  const root = execution.get(testName);
  if (root?.terminal === "pass" || root?.terminal === "skip") return false;
  return [...execution.values()].some(({ marker, terminal }) => marker && terminal !== "pass" && terminal !== "skip");
}

export function classifyVerdict(run: TestRun, testName: string): Verdict {
  const { tests, buildFailed } = readEvents(run.output, testName);
  if (buildFailed) return { kind: "untestable", reason: "Go build failed" };
  const failed = run.timedOut || (run.exitCode !== null && run.exitCode !== 0);
  if (failed && tests.some((execution) => hasBugMarker(execution, testName))) {
    return { kind: "bug" };
  }
  if (run.timedOut) return { kind: "untestable", reason: "Go test timed out without a failing bug marker" };
  const outcomes = tests.map((execution) => execution.get(testName)?.terminal);
  if (run.exitCode === 0 && outcomes.includes("pass")) return { kind: "good" };
  if (!tests.length) return { kind: "untestable", reason: "Named test did not run (no match or setup failure)" };
  if (outcomes.every((outcome) => outcome === "skip")) return { kind: "untestable", reason: "Named test skipped" };
  return { kind: "untestable", reason: "Go test did not pass or report the bug" };
}
