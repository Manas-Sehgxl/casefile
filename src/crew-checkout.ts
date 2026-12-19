import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, chmodSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { durableWrite } from "./durable.ts";
import { checkPath, checkSha } from "./history-git.ts";
import { program } from "./programs.ts";
import { checkBranch, repoName } from "./publisher-command.ts";

const exec = promisify(execFile);
export const reproFile = "casefile_repro/repro_test.go";
const regressionFile = "casefile_repro/regression_test.go";

export async function crewGit(dir: string, args: string[], signal?: AbortSignal): Promise<string> {
  checkPath(dir);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
  return (await exec(program("git"), ["--no-replace-objects", "-c", "core.hooksPath=/dev/null", ...args], {
    cwd: dir, signal, env, maxBuffer: 8 * 1024 * 1024,
  })).stdout;
}

export async function freshCheckout(base: string, sha: string, parent: string, branch: string, signal?: AbortSignal): Promise<string> {
  checkSha(sha);
  checkBranch(branch);
  const checkout = join(parent, "checkout");
  await crewGit(parent, ["clone", "-q", "--local", "--no-hardlinks", "--no-checkout", "--template=", "--", base, checkout], signal);
  await crewGit(checkout, ["remote", "remove", "origin"], signal);
  await crewGit(checkout, ["switch", "-q", "-C", branch, sha], signal);
  return checkout;
}

function safePath(root: string, relative: string): string {
  if (relative.split("/").some((part) => !part || /^\.{1,2}$|^\.git$/i.test(part))) throw new Error("Unsafe checkout path.");
  checkPath(relative);
  const path = resolve(root, relative);
  if (!path.startsWith(`${root}${sep}`)) throw new Error("Checkout path escapes its root.");
  return path;
}

type Entry = { hash: string; mode: number; file: boolean };
export type Snapshot = Record<string, Entry>;

export function snapshot(root: string): Snapshot {
  const entries: [string, Entry][] = [];
  function walk(prefix: string): void {
    for (const item of readdirSync(join(root, prefix), { withFileTypes: true })) {
      if (!prefix && item.name === ".git") continue;
      const key = `${prefix}${item.name}`;
      const path = safePath(root, key);
      const info = lstatSync(path);
      if (info.isDirectory()) walk(`${key}/`);
      else {
        if (!info.isFile() && !info.isSymbolicLink()) throw new Error("Non-file entry in checkout.");
        const hash = createHash("sha256").update(info.isFile() ? readFileSync(path) : readlinkSync(path)).digest("hex");
        entries.push([key, { hash, mode: info.mode & 0o777, file: info.isFile() }]);
      }
    }
  }
  walk("");
  return Object.fromEntries(entries);
}

export function differences(before: Snapshot, after: Snapshot): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().filter((name) => {
    return JSON.stringify(Object.hasOwn(before, name) ? before[name] : null) !== JSON.stringify(Object.hasOwn(after, name) ? after[name] : null);
  });
}

function protectedFile(name: string, exists: boolean): boolean {
  return /(?:^|\/)(?:testdata|\.github|\.circleci|\.gitlab|\.buildkite|\.azure-pipelines)(?:\/|$)/i.test(name)
    || /(?:^|\/)(?:go\.mod|\.gitmodules|\.gitlab-ci\.yml|\.travis\.yml|azure-pipelines\.yml|Jenkinsfile|Makefile|\.gitattributes)$/i.test(name)
    || name === reproFile || (exists && /_test\.go$/i.test(name));
}

export function fixChanges(before: Snapshot, after: Snapshot): string[] {
  const changes = differences(before, after);
  if (changes.some((name) => protectedFile(name, Object.hasOwn(before, name)))) throw new Error("Fix changed protected files.");
  if (changes.some((name) => (Object.hasOwn(after, name) && !after[name]!.file) || (Object.hasOwn(before, name) && !before[name]!.file))) {
    throw new Error("Fix changed a symbolic link.");
  }
  if (!changes.some((name) => name.endsWith(".go") && !name.endsWith("_test.go"))) throw new Error("Fix did not change library code.");
  return changes;
}

export function readRepro(dir: string, before: Snapshot): string {
  const after = snapshot(dir);
  const changes = differences(before, after);
  if (changes.length !== 1 || changes[0] !== reproFile || !after[reproFile]?.file || Object.hasOwn(before, reproFile)) {
    throw new Error("Reproducer did not create exactly the required test file.");
  }
  const source = readFileSync(join(dir, reproFile), "utf8");
  if (source.length > 32_000 || !/^package\s+casefile_repro\b/m.test(source) || !/^func\s+TestCasefileRepro\s*\(/m.test(source) || !source.includes("CASEFILE_BUG:")) {
    throw new Error("Reproduction does not meet the test contract.");
  }
  return source;
}

export function installRepro(dir: string, source: string): void {
  mkdirSync(join(dir, "casefile_repro"), { mode: 0o700 });
  durableWrite(join(dir, reproFile), source);
}

export function copyFix(source: string, target: string, changes: string[], after: Snapshot, repro: string): void {
  for (const name of changes) {
    const dst = safePath(target, name);
    if (!Object.hasOwn(after, name)) rmSync(dst);
    else {
      mkdirSync(dirname(dst), { recursive: true });
      durableWrite(dst, readFileSync(safePath(source, name)));
      chmodSync(dst, after[name]!.mode);
    }
  }
  mkdirSync(join(target, "casefile_repro"), { mode: 0o700 });
  durableWrite(join(target, regressionFile), repro.replace(/\bTestCasefileRepro\b/, "TestReportedRegression"));
}

export async function commitFix(dir: string, repo: string, signal?: AbortSignal): Promise<string> {
  await crewGit(dir, ["add", "-A", "--", "."], signal);
  await crewGit(dir, ["-c", "user.name=Casefile crew", "-c", "user.email=casefile@example.invalid", "-c", "commit.gpgsign=false",
    "commit", "-qm", "Fix reported regression"], signal);
  await crewGit(dir, ["remote", "add", "origin", `https://github.com/${repoName(repo)}.git`], signal);
  const sha = (await crewGit(dir, ["rev-parse", "HEAD"], signal)).trim();
  checkSha(sha);
  return sha;
}
