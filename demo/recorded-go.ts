import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { runGo } from "../src/go-runner.ts";
import { checkoutModuleDir } from "../src/module-dir.ts";

function recordedFailure(dir: string, reproduction: string): boolean {
  if (reproduction.includes("Double(4)")) return readFileSync(join(dir, "arithmetic.go"), "utf8").includes("n*2 + 1");
  if (reproduction.includes("FloorZero(-4)")) return readFileSync(join(dir, "limits.go"), "utf8").includes("return 1");
  throw new Error("No recorded result for this reproduction.");
}

export const recordedGo: typeof runGo = async (args, { dir: root, moduleDir, signal, download }) => {
  signal?.throwIfAborted();
  const dir = checkoutModuleDir(root, moduleDir);
  if (!dir) throw new Error("Missing demo Go module directory.");
  if (download || !["test", "vet"].includes(args[0] ?? "")) throw new Error("Unexpected recorded Go operation.");
  const pkg = "example.invalid/casefile-demo";
  const done = (exitCode: number, ...rows: object[]) => ({
    exitCode, timedOut: false, durationMs: 0, output: rows.map((row) => JSON.stringify(row) + "\n").join(""),
  });
  if (args[0] === "vet") return done(0, {});
  const index = args.indexOf("-run");
  if (index < 0) return done(0, { Action: "pass", Package: pkg });
  const Test = /^\^(Test\w+)\$$/.exec(args[index + 1] ?? "")?.[1];
  const packageDir = args.at(-1);
  if (!Test || (packageDir !== "." && packageDir !== "./casefile_repro")) throw new Error("Unknown recorded Go check.");
  const tests = join(dir, packageDir);
  const reproduction = readdirSync(tests).filter((file) => /^(?:casefile_\d+_test|repro_test)\.go$/.test(file))
    .map((file) => readFileSync(join(tests, file), "utf8")).join("\n");
  const fails = recordedFailure(dir, reproduction);
  const Package = pkg + (packageDir === "." ? "" : "/casefile_repro");
  return done(fails ? 1 : 0, { Action: "run", Package, Test },
    ...(fails ? [{ Action: "output", Package, Test, Output: "CASEFILE_BUG: recorded wrong value\n" }] : []),
    { Action: fails ? "fail" : "pass", Package, Test });
};
