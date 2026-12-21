import { lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { isAbsolute, join, posix } from "node:path";
import { crewGit, freshCheckout, reproFile } from "./crew-checkout.ts";
import { testName } from "./crew-go.ts";
import { durableWrite, missing } from "./durable.ts";
import { detectReproModule, goTestFunctions, rewriteImports } from "./go-source.ts";
import { runGo } from "./go-runner.ts";
import type { GoRunResult } from "./go-runner.ts";
import { checkPath, checkSha } from "./history-git.ts";
import { checkoutModulePath, gitModulePath, goDiagnostic, moduleFile, moduleRelative } from "./module-dir.ts";
import { asRecord } from "./publish-values.ts";
import { safeText } from "./report-cases.ts";

export type Check = { kind: "pass" | "fail" | "cannot compare"; reason?: string };
export interface Commit { repoDir: string; sha: string }
export interface ScoreRunner { root: string; cacheDir: string; timeoutMs: number; moduleDir?: string }

export function checkTestPath(path: string): void {
  checkPath(path);
  if (!path.endsWith("_test.go") || path.split("/").some((part) => !/^[\w.-]+$/.test(part) || /^\.{1,2}$|^\.git$/i.test(part))) {
    throw new Error("Expected a repository-relative Go test file path.");
  }
}

function validateCommit({ repoDir, sha }: Commit): void {
  checkPath(repoDir);
  if (!isAbsolute(repoDir)) throw new Error("Expected an absolute local Git repository path.");
  checkSha(sha);
}

export async function parentOf(commit: Commit): Promise<string | undefined> {
  validateCommit(commit);
  const { repoDir, sha } = commit;
  if ((await crewGit(repoDir, ["cat-file", "-t", sha])).trim() !== "commit") throw new Error("Expected a Git commit object.");
  const [self, parent] = (await crewGit(repoDir, ["rev-list", "--parents", "-n", "1", sha])).trim().split(" ");
  if (self !== sha) throw new Error("Could not read the commit’s parents.");
  if (parent) checkSha(parent);
  return parent;
}

export async function isAncestor(fix: Commit, culprit: string): Promise<boolean> {
  validateCommit(fix);
  checkSha(culprit);
  try { await crewGit(fix.repoDir, ["merge-base", "--is-ancestor", culprit, fix.sha]); }
  catch (error) {
    if (asRecord(error)?.code === 1) return false;
    throw error;
  }
  return true;
}

function info(path: string) {
  try { return lstatSync(path); }
  catch (error) { if (!missing(error)) throw error; }
}

function putTest(dir: string, file: string, source: string): void {
  const parts = file.split("/");
  const name = parts.pop()!;
  for (const part of parts) {
    dir = join(dir, part);
    const stat = info(dir);
    if (!stat) mkdirSync(dir, { mode: 0o700 });
    else if (!stat.isDirectory()) throw new Error("Test path crosses a non-directory in the crew fix.");
  }
  const path = join(dir, name);
  const stat = info(path);
  if (stat && !stat.isFile()) throw new Error("Test path is not a regular file in the crew fix.");
  durableWrite(path, source);
}

async function checkout<T>(commit: Commit, runner: ScoreRunner, run: (dir: string) => Promise<T>): Promise<T> {
  validateCommit(commit);
  const root = mkdtempSync(join(runner.root, `checkout-${process.pid}-`));
  try {
    const dir = await freshCheckout(commit.repoDir, commit.sha, root, "casefile/score");
    const head = await crewGit(dir, ["rev-parse", "HEAD"]);
    if (head.trim() !== commit.sha) throw new Error("Expected a Git commit object.");
    return await run(dir);
  }
  finally { rmSync(root, { recursive: true, force: true }); }
}

function event(line: string): Record<string, unknown> | undefined {
  if (!line.startsWith("{")) return;
  try { return asRecord(JSON.parse(line)); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
}

function diagnostic(value: string): string {
  return safeText(value.slice(0, 600)).replace(/\s+/gu, " ").trim();
}

const missingModuleReason = "Go module missing from the prepared cache; run score prepare";

function missingModule(output: string): boolean {
  return output.includes("module lookup disabled by GOPROXY=off") || /\/cache\/mod(?:\/[^\r\n]*)?: read-only file system/u.test(output);
}

function testResult(run: GoRunResult, names: readonly string[], moduleDir?: string): Check {
  const unavailable = (reason: string): Check => ({ kind: "cannot compare", reason });
  if (run.timedOut) return unavailable("Go test timed out.");
  if (run.exitCode === null || run.exitCode === 125) return unavailable("The offline Go container did not complete.");
  if (run.output.includes("[casefile: output truncated]")) return unavailable("Go test output was truncated.");
  const lines = run.output.split("\n");
  const events = lines.map(event).filter((row) => row !== undefined);
  if (run.exitCode !== 0 && (lines.some((line) => !line.startsWith("{") && missingModule(line)) ||
    events.some((row) => row.Action === "build-output" && typeof row.Output === "string" && missingModule(row.Output)))) {
    return unavailable(missingModuleReason);
  }
  if (events.some((row) => row.Action === "build-fail" || typeof row.FailedBuild === "string")) {
    const details = events.find((row) => row.Action === "build-output" && typeof row.Output === "string" && !row.Output.startsWith("#"));
    const reason = typeof details?.Output === "string" ? diagnostic(goDiagnostic(details.Output, moduleDir)) : "";
    return unavailable(reason ? `Go build failed: ${reason}` : "Go build failed.");
  }
  const ran = new Set<string>();
  const finished = new Map<string, unknown>();
  for (const { Action, Test, Package } of events) {
    if (typeof Test !== "string" || typeof Package !== "string" || !names.includes(Test)) continue;
    if (Action === "run") ran.add(Test);
    if (ran.has(Test) && (Action === "pass" || Action === "fail" || Action === "skip")) finished.set(Test, Action);
  }
  if (run.exitCode !== 0 && names.some((name) => finished.get(name) === "fail")) return { kind: "fail" };
  if (run.exitCode === 0 && names.every((name) => finished.get(name) === "pass")) return { kind: "pass" };
  return unavailable("Not all selected Go tests ran to a pass or failure (no match, skip, or setup failure).");
}

async function tests(dir: string, pkg: string, names: string[], runner: ScoreRunner): Promise<Check> {
  const args = ["test", "-json", "-count=1", "-run", `^(${names.join("|")})$`, pkg === "." ? "." : `./${pkg}`];
  return testResult(await runGo(args, { ...runner, dir, readOnlyCache: true }), names, runner.moduleDir);
}

export async function prepareScoreCommit(commit: Commit, runner: ScoreRunner): Promise<void> {
  await checkout(commit, runner, async (dir) => {
    if (!checkoutModulePath(dir, runner.moduleDir)) throw new Error("Checkout has no usable Go module.");
    const run = await runGo(["mod", "download", "all"], { ...runner, dir, download: true });
    if (run.exitCode !== 0 || run.timedOut) throw new Error("Go dependency download failed.");
  });
}

export async function runScoreRepro(commit: Commit, source: string, from: string, runner: ScoreRunner): Promise<Check> {
  return checkout(commit, runner, async (dir) => {
    const to = checkoutModulePath(dir, runner.moduleDir);
    if (!to) throw new Error("Checkout has no usable Go module.");
    putTest(dir, moduleFile(runner.moduleDir, reproFile), rewriteImports(source, from, to));
    return tests(dir, "casefile_repro", [testName], runner);
  });
}

export async function scoreReproModule(head: Commit, source: string, moduleDir?: string): Promise<string> {
  validateCommit(head);
  const path = await gitModulePath(head.repoDir, head.sha, moduleDir);
  if (!path) throw new Error("Frozen head has no usable Go module.");
  return detectReproModule(source, path);
}

async function treeTest(commit: Commit, file: string): Promise<string | undefined> {
  const { repoDir, sha } = commit;
  const entry = await crewGit(repoDir, ["ls-tree", sha, "--", file]);
  if (!entry) return;
  if (!/^100(?:644|755) blob /.test(entry)) throw new Error("A listed maintainer test is not a regular file.");
  return crewGit(repoDir, ["show", `${sha}:${file}`]);
}

async function testOverlay(maintainer: Commit, files: readonly string[]) {
  const parent = await parentOf(maintainer);
  const overlay = new Map<string, string>();
  const packages = new Map<string, Set<string>>();
  for (const file of files) {
    checkTestPath(file);
    const source = await treeTest(maintainer, file);
    if (source === undefined) throw new Error("A listed test file is missing from the maintainer fix.");
    overlay.set(file, source);
    const previous = parent && await treeTest({ ...maintainer, sha: parent }, file);
    const old = goTestFunctions(previous || "");
    const pkg = posix.dirname(file);
    for (const [name, body] of goTestFunctions(source)) {
      if (old.get(name) === body) continue;
      if (!packages.has(pkg)) packages.set(pkg, new Set());
      packages.get(pkg)!.add(name);
    }
  }
  return { overlay, packages };
}

export async function runMaintainerTests(maintainer: Commit, files: readonly string[], fix: Commit, runner: ScoreRunner): Promise<Check> {
  const { moduleDir } = runner;
  if (files.some((file) => !moduleRelative(moduleDir, posix.dirname(file)))) {
    return { kind: "cannot compare", reason: "A listed maintainer test is outside the Go module." };
  }
  const { overlay, packages } = await testOverlay(maintainer, files);
  if (!packages.size) return { kind: "cannot compare", reason: "No new or changed maintainer test functions in the listed files." };
  return checkout(fix, runner, async (dir) => {
    if (moduleDir && moduleDir !== "." && !checkoutModulePath(dir, moduleDir)) throw new Error("Checkout has no usable Go module.");
    for (const [file, source] of overlay) putTest(dir, file, source);
    let result: Check = { kind: "pass" };
    for (const [pkg, names] of packages) {
      const check = await tests(dir, moduleRelative(moduleDir, pkg)!, [...names], runner);
      if (check.kind === "cannot compare") return check.reason === missingModuleReason ? check : { ...check, reason: `${pkg}: ${check.reason}` };
      if (check.kind === "fail") result = check;
    }
    return result;
  });
}

export function checkError(error: unknown): Check {
  const message = error instanceof Error ? error.message : "Required operation failed.";
  const reason = message.startsWith("Command failed:") ? "A required Git command failed; check the saved checkout and commit history." : diagnostic(message);
  return { kind: "cannot compare", reason };
}
