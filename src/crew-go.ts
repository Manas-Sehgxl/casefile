import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanCheckouts, materializeCheckout } from "./checkout.ts";
import { freshCheckout } from "./crew-checkout.ts";
import { readJson, writeJson } from "./durable.ts";
import { detectReproModule } from "./go-source.ts";
import { gitModulePath } from "./module-dir.ts";
import { runGo } from "./go-runner.ts";
import type { GoRunResult } from "./go-runner.ts";
import { vetFindings } from "./go-vet.ts";
import type { VetFinding } from "./go-vet.ts";
import type { Target } from "./night-config.ts";
import { checkTestDir } from "./regression.ts";
import { classifyVerdict } from "./verdict.ts";
import type { Verdict } from "./verdict.ts";

export interface CrewGo {
  cacheDir: string;
  timeoutMs: number;
  concurrency: number;
  signal?: AbortSignal;
  runner?: typeof runGo;
  moduleDir?: string;
}

export interface Baseline { failures: string[]; vet: VetFinding[] }
export const testName = "TestCasefileRepro";
export const regressionName = "TestReportedRegression";

export async function go(args: string[], dir: string, options: CrewGo, download = false): Promise<GoRunResult> {
  const result = await (options.runner ?? runGo)(args, { ...options, dir, download, maxOutputBytes: 64 * 1024 * 1024 });
  if (result.exitCode === 125 && !result.timedOut) throw new Error("Podman did not start the Go container.");
  return result;
}

export async function reproRun(dir: string, options: CrewGo, name = testName, packageDir = "casefile_repro"): Promise<{ verdict: Verdict; output: string }> {
  checkTestDir(packageDir);
  if (!/^Test[A-Za-z0-9_]*$/.test(name)) throw new Error("Invalid Go test name.");
  const result = await go(["test", "-json", "-count=1", "-run", `^${name}$`, packageDir === "." ? "." : `./${packageDir}`], dir, options);
  return { verdict: classifyVerdict(result, name), output: result.output.slice(-12_000) };
}

export async function reproAt(target: Target, sha: string, source: string, root: string, options: CrewGo) {
  const { moduleDir } = target;
  const path = await gitModulePath(target.repoDir, target.headSha, moduleDir, options.signal);
  if (!path) throw new Error("Head does not have a usable Go module.");
  const repro = { source, modulePath: detectReproModule(source, path) };
  const checkout = await materializeCheckout({ repoDir: target.repoDir, sha, repro, checkoutRoot: root, moduleDir, signal: options.signal });
  try {
    if (checkout.modulePath) return await reproRun(checkout.dir, { ...options, moduleDir });
    return { verdict: { kind: "untestable", reason: "No usable Go module." } as const, output: "" };
  } finally { rmSync(checkout.dir, { recursive: true, force: true }); }
}

export function testFailures(result: GoRunResult): string[] {
  if (result.timedOut || result.exitCode === null || result.output.includes("[casefile: output truncated]")) {
    throw new Error("Full test suite did not complete with usable output.");
  }
  const packages = new Set<string>();
  const failures = new Set<string>();
  for (const line of result.output.split("\n")) {
    if (!line.startsWith("{")) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(line); } catch { continue; }
    if (!parsed || typeof parsed !== "object") continue;
    const row = parsed as Record<string, unknown>;
    if (typeof row.Package !== "string") continue;
    const pkg = row.Package;
    if (row.Action === "build-fail" || typeof row.FailedBuild === "string") failures.add(`${pkg} build`);
    if (row.Action === "fail") failures.add(typeof row.Test === "string" ? `${pkg} ${row.Test}` : pkg);
    if (row.Test === undefined && ["pass", "fail", "skip"].includes(String(row.Action))) packages.add(pkg);
  }
  if (!packages.size || (result.exitCode !== 0 && !failures.size)) throw new Error("Full test suite provided no usable verdicts.");
  return [...failures].sort((a, b) => a < b ? -1 : Number(a > b));
}

export function fullSuite(dir: string, options: CrewGo): Promise<GoRunResult> {
  return go(["test", "-json", "-count=1", `-p=${options.concurrency}`, "./..."], dir, options);
}

export async function storeBaseline(target: Target, path: string, options: CrewGo): Promise<Baseline> {
  const existing = readJson<Baseline>(path);
  if (existing?.vet) return existing;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(join(dirname(path), "baseline-"));
  try {
    const dir = await freshCheckout(target.repoDir, target.headSha, temp, "casefile/baseline", options.signal);
    const moduleOptions = { ...options, moduleDir: target.moduleDir };
    const vet = vetFindings(await go(["vet", "-json", "./..."], dir, moduleOptions), target.moduleDir);
    const baseline: Baseline = { vet, failures: existing?.failures ?? testFailures(await fullSuite(dir, moduleOptions)) };
    options.signal?.throwIfAborted();
    writeJson(path, baseline);
    return baseline;
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

export function clearHistoryCheckouts(dir: string): Promise<void> { return cleanCheckouts(dir); }

