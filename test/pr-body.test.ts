import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPrBody } from "../src/pr-body.ts";
import type { PrBodyOptions } from "../src/pr-body.ts";

const sha = "e".repeat(40);
const input: PrBodyOptions = {
  report: { reference: "#12", summary: "Parser panics\n@maintainers" },
  failure: "TestEmptyInput: expected an error\n\x1b[2Jpanic",
  origin: { kind: "commit", sha, summary: "Introduce parser" },
  changes: "Check for empty input. Fixes #12.",
  tests: [{ name: "go test ./...", status: "passed" }],
  gate: { status: "failed", headSha: sha, issues: [], conditions: [{ status: "ERROR", metricKey: "coverage" }] },
  attempts: ["Reproduced", "Added a guard"],
};

test("renders a short, neutralised PR description with typed results and a review notice", () => {
  const body = buildPrBody(input);
  assert.match(body, /automated crew\. Needs human review/);
  assert.match(body, /Report: ＃12 — Parser panics ＠maintainers/);
  assert.match(body, /Failing test: TestEmptyInput: expected an error/);
  assert.ok(body.includes(`Guilty commit: ${sha} — Introduce parser`));
  assert.match(body, /Changes: Check for empty input/);
  assert.match(body, /go test \.\/\.\.\.: passed/);
  assert.match(body, /Quality gate: failed \(1 failed conditions, 0 reported issues\)/);
  assert.match(body, /Attempts \(2\):\n- Reproduced\n- Added a guard/);
  for (const unsafe of ["\x1b", "@maintainers", "#12"]) assert.ok(!body.includes(unsafe));
});

test("can report no guilty commit and an unavailable gate without inventing results", () => {
  const body = buildPrBody({ ...input, origin: { kind: "always-broken" }, gate: { status: "unavailable", reason: "Timed out" },
    tests: [], attempts: [] });
  assert.match(body, /Guilty commit: Always broken/);
  assert.match(body, /Quality gate: unavailable — Timed out/);
  assert.match(body, /No test results recorded/);
  assert.match(body, /Attempts \(0\)/);
});
