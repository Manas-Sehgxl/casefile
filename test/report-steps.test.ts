import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReportSteps } from "../src/report-steps.ts";
import type { RunEvent } from "../src/run-log.ts";

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 22) + seconds * 1_000).toISOString();
const event = (second: number, fields: Partial<RunEvent>): RunEvent => ({
  at: at(second), step: "night", activity: "work", message: "Saved event", ...fields,
});

test("step times close on restart, retry, next case, outcomes, and ignore late gate checks", () => {
  const first = "expr-1";
  const second = "expr-2";
  const third = "expr-3";
  const events = [
    event(0, { kind: "start" }),
    event(1, { caseId: first, step: "read", message: "Started." }),
    event(2, { caseId: first, step: "read", message: "Read details." }),
    event(3, { caseId: first, step: "reproduce" }),
    event(4, { caseId: first, step: "reproduce", message: "Test saved." }),
    event(5, { kind: "restart" }),
    event(7, { caseId: first, step: "reproduce", kind: "resume", message: `Picked up ${first} again.` }),
    event(8, { caseId: first, step: "challenge" }),
    event(9, { caseId: first, step: "history" }),
    event(10, { caseId: first, step: "fix" }),
    event(11, { caseId: first, step: "verify" }),
    event(12, { caseId: first, step: "gate" }),
    event(13, { caseId: first, step: "finish", message: "Outcome: fixed." }),
    event(14, { caseId: first, step: "gate", message: "Late gate recheck." }),
    event(15, { caseId: second, step: "read", message: "Started." }),
    event(16, { caseId: second, step: "read", message: "Read details." }),
    event(17, { caseId: third, step: "read", message: "Started." }),
    event(18, { caseId: third, step: "fix" }),
    event(19, { caseId: third, step: "finish", message: "Outcome: error." }),
    event(20, { caseId: first, step: "read", message: "Started." }),
    event(21, { caseId: first, step: "reproduce" }),
    event(22, { caseId: first, step: "finish", message: "Outcome: fixed." }),
    event(23, { caseId: first, step: "gate", message: "Late gate recheck." }),
    event(24, { kind: "complete" }),
  ];
  const times = buildReportSteps(events, [
    { at: at(5), message: "The night was stopped with SIGKILL." },
    { at: at(7), message: "Started again (restart 1)." },
  ]);
  const spans = (caseId: string, step: string) => times.spans.filter((span) => span.caseId === caseId && span.step === step);
  assert.deepEqual(spans(first, "read").map(({ start, end }) => [start, end]), [[Date.parse(at(1)), Date.parse(at(3))], [Date.parse(at(20)), Date.parse(at(21))]]);
  assert.deepEqual(spans(first, "reproduce").map(({ start, end }) => [start, end]), [
    [Date.parse(at(3)), Date.parse(at(4))], [Date.parse(at(7)), Date.parse(at(8))], [Date.parse(at(21)), Date.parse(at(22))],
  ]);
  assert.equal(spans(first, "gate").length, 1);
  assert.deepEqual(spans(second, "read").map(({ start, end }) => [start, end]), [[Date.parse(at(15)), Date.parse(at(16))]]);
  assert.deepEqual([times.nightStart, times.nightEnd, times.lastCaseEnd], [Date.parse(at(0)), Date.parse(at(24)), Date.parse(at(22))]);
  assert.deepEqual(times.crash, { at: Date.parse(at(5)), recoverySeconds: 2 });
});

test("the restart journal closes a crash when the supervisor log omits its restart", () => {
  const events = [event(5, { kind: "restart" })];
  const times = buildReportSteps(events, [{ at: at(0), message: "The night was stopped with SIGKILL." }]);
  assert.deepEqual(times.crash, { at: Date.parse(at(0)), recoverySeconds: 5 });
});
