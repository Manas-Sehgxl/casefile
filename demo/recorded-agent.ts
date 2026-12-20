import { mkdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { durableWrite, writeJson } from "../src/durable.ts";
import { checkPath } from "../src/history-git.ts";
import { checkoutModuleDir } from "../src/module-dir.ts";
import { firstFixMarker, reports } from "./fixture.ts";

const args = process.argv.slice(2);
const resultFile = args[args.indexOf("--result-file") + 1] ?? "";
checkPath(resultFile);
if (!args.includes("--result-file") || !isAbsolute(resultFile)) throw new Error("Expected a local result file.");
const prompt = readFileSync(0, "utf8");
const report = reports.find(({ title }) => prompt.includes(title));

function workerDir(): string {
  const moduleDir = /^The Go module is in (\S+)\/\. /.exec(prompt.split("\n", 2)[1] ?? "")?.[1];
  const dir = checkoutModuleDir(process.cwd(), moduleDir);
  if (!dir) throw new Error("Missing demo Go module directory.");
  return dir;
}

function record(): string {
  if (prompt.startsWith("Reporter:")) return JSON.stringify({ title: report?.title ?? "The demo library" });
  if (!report) throw new Error("No recorded answer for this report.");
  if (!("expr" in report)) return JSON.stringify({ decision: "cannot_tell", reason: "No input or observed result.", expected: "", actual: "", snippet: "" });
  if (prompt.startsWith("Reproducer:")) {
    const dir = join(workerDir(), "casefile_repro");
    mkdirSync(dir, { mode: 0o700 });
    durableWrite(join(dir, "repro_test.go"), `package casefile_repro

import (
  "testing"
  demo "example.invalid/casefile-demo"
)

func TestCasefileRepro(t *testing.T) {
  if got := demo.${report.expr}; got != ${report.want} {
    t.Errorf("CASEFILE_BUG: got %d, want ${report.want}", got)
  }
}
`);
    return "Recorded reproduction written.";
  }
  if (prompt.startsWith("Fixer:")) {
    const dir = workerDir();
    if (report === reports[0]) {
      const retry = prompt.includes("Quality gate failed.");
      const implementation = retry ? "return n * 2" : `return n + n // ${firstFixMarker}\n`;
      durableWrite(join(dir, "arithmetic.go"), `package demo\n\nfunc Double(n int) int { ${implementation} }\n`);
    } else {
      durableWrite(join(dir, "limits.go"), "package demo\n\nfunc FloorZero(n int) int {\n\tif n < 0 { return 0 }\n\treturn n\n}\n");
    }
    return "Recorded fix written.";
  }
  if (prompt.includes("Independently compare")) return JSON.stringify({ verdict: "same_bug", reason: "The observed value matches the report." });
  return JSON.stringify({ decision: "actionable", reason: "The report gives input and output.", expected: String(report.want), actual: "One higher", snippet: report.expr });
}

const result = { session_id: "demo-recording", exit_classification: "success", final_text: record() };
writeJson(resultFile, result);
console.log(JSON.stringify(result));
