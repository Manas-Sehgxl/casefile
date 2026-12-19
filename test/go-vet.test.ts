import assert from "node:assert/strict";
import { test } from "node:test";
import { newVetFindings, vetFindings } from "../src/go-vet.ts";

const run = (output: string, exitCode = 1, timedOut = false) => ({ output, exitCode, timedOut, durationMs: 1 });

test("vet compares packages, filenames, messages and multiplicity but not diagnostic positions", () => {
  const baseline = vetFindings(run("# example.test/a\n# [example.test/a]\n./a.go:2:1: expected 2 values\n"));
  assert.deepEqual(newVetFindings(baseline, vetFindings(run("# example.test/a\n/work/a.go:85:3: expected 2 values\n"))), []);
  const current = vetFindings(run([
    "# example.test/a", "a.go:85: expected 2 values", "a.go:86:4: expected 2 values", "a.go:87:3: expected 3 values",
    "b.go:1:3: expected 2 values", "# example.test/b", "a.go:5:9: expected 2 values",
  ].join("\n")));
  assert.deepEqual(newVetFindings(baseline, current), [
    "example.test/a a.go: expected 2 values", "example.test/a a.go: expected 3 values",
    "example.test/a b.go: expected 2 values", "example.test/b a.go: expected 2 values",
  ]);
});

test("vet distinguishes a clean run from timed-out, truncated or unclassified failures", () => {
  assert.deepEqual(vetFindings(run("", 0)), []);
  for (const result of [run(""), run("unexpected compiler output"), run("", 0, true), run("[casefile: output truncated]", 0)]) {
    assert.throws(() => vetFindings(result), /did not complete with usable output/);
  }
});
