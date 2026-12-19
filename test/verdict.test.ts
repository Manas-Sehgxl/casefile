import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyVerdict } from "../src/verdict.ts";

const started = '{"Time":"2026-01-01T10:00:00Z","Action":"run","Package":"example.org/lib/casefile_repro","Test":"TestRepro"}';
const marker = '{"Action":"output","Package":"example.org/lib/casefile_repro","Test":"TestRepro","Output":"    repro_test.go:12: CASEFILE_BUG: unexpected match\\n"}';
const ordinary = '{"Action":"output","Package":"example.org/lib/casefile_repro","Test":"TestRepro","Output":"    repro_test.go:12: setup failed\\n"}';
const pass = '{"Action":"pass","Package":"example.org/lib/casefile_repro","Test":"TestRepro","Elapsed":0}';
const fail = '{"Action":"fail","Package":"example.org/lib/casefile_repro","Test":"TestRepro","Elapsed":0}';
const subtest = (line: string): string => line.replace('"TestRepro"', '"TestRepro/subcase"');
const cases = [
  ["reported bug", 1, false, [started, marker, fail], "bug"],
  ["passing named test", 0, false, [started, pass], "good"],
  ["passing marker", 0, false, [started, marker, pass], "good"],
  ["passing marker with unrelated package failure", 1, false, [started, marker, pass], "untestable"],
  ["passing marker in a prior execution", 1, false, [started, marker, pass, started, fail], "untestable"],
  ["failing subtest marker", 1, false, [started, subtest(started), subtest(marker), subtest(fail), fail], "bug"],
  ["passing subtest marker", 1, false, [started, subtest(started), subtest(marker), subtest(pass), fail], "untestable"],
  ["different failure", 1, false, [started, ordinary, fail], "untestable"],
  ["timeout", null, true, [started, ordinary], "untestable"],
  ["timeout after marker", null, true, [started, marker], "bug"],
  ["build failure", 1, false, ['{"Action":"build-fail","ImportPath":"example.org/lib"}'], "untestable"],
  ["raw output with a marker", 1, false, [started, "CASEFILE_BUG:", fail], "untestable"],
  ["pass without run", 0, false, [pass], "untestable"],
  ["skip", 0, false, [started, pass.replace('"pass"', '"skip"')], "untestable"],
  ["no matching tests", 0, false, ['{"Action":"output","Package":"example.org/lib","Output":"testing: warning: no tests to run\\n"}', '{"Action":"pass","Package":"example.org/lib"}'], "untestable"],
] as const;

for (const [name, exitCode, timedOut, events, expected] of cases) {
  test(`classifies ${name}`, () => {
    const verdict = classifyVerdict({ exitCode, timedOut, output: events.join("\n") }, "TestRepro");
    assert.equal(verdict.kind, expected);
    if (verdict.kind === "untestable") assert.ok(verdict.reason.length > 0);
  });
}
