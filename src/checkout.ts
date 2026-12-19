import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { program } from "./programs.ts";
import { modulePath, rewriteImports } from "./go-source.ts";
import { checkPath, checkSha, git } from "./history-git.ts";

export { rewriteImports } from "./go-source.ts";

export interface CheckoutOptions {
  repoDir: string;
  sha: string;
  checkoutRoot: string;
  repro: { source: string; modulePath: string };
  signal?: AbortSignal;
}

function notRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ESRCH";
  }
}

export async function cleanCheckouts(checkoutRoot: string): Promise<void> {
  checkPath(checkoutRoot);
  await mkdir(checkoutRoot, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(checkoutRoot, { withFileTypes: true })) {
    const owner = /^checkout-([1-9]\d{0,9})-[a-zA-Z0-9]{6}$/.exec(entry.name);
    const pid = Number(owner?.[1]);
    if (entry.isDirectory() && pid > 1 && pid <= 2_147_483_647 && notRunning(pid)) {
      await rm(join(checkoutRoot, entry.name), { recursive: true, force: true });
    }
  }
}

function completion(command: string, child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`${command} failed (exit ${code}).`)));
  });
}

async function exportCommit(repoDir: string, sha: string, dir: string, signal?: AbortSignal): Promise<void> {
  // Separate archive directories never register Git worktrees or hold their locks after a crash.
  const archive = spawn(program("git"), ["--no-replace-objects", "archive", "--format=tar", sha], {
    cwd: repoDir, stdio: ["ignore", "pipe", "ignore"], signal,
  });
  const tar = spawn(program("tar"), ["-xf", "-", "--no-same-owner", "--no-same-permissions"], {
    cwd: dir, stdio: [archive.stdout, "ignore", "ignore"], signal,
  });
  archive.stdout.destroy();
  const results = await Promise.allSettled([completion("git archive", archive), completion("tar", tar)]);
  signal?.throwIfAborted();
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

async function durableRepro(dir: string, source: string): Promise<void> {
  await mkdir(dir, { mode: 0o700 });
  const temp = join(dir, `.repro-${randomUUID()}`);
  const file = await open(temp, "wx", 0o600);
  try {
    await file.writeFile(source);
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temp, join(dir, "repro_test.go"));
  const directory = await open(dir, "r");
  try { await directory.sync(); } finally { await directory.close(); }
}

async function checkoutModule(dir: string): Promise<string | undefined> {
  const file = join(dir, "go.mod");
  const info = await lstat(file).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  });
  if (!info?.isFile()) return;
  return modulePath(await readFile(file, "utf8"));
}

export async function materializeCheckout(options: CheckoutOptions): Promise<{ dir: string; modulePath?: string }> {
  const { repoDir, sha, checkoutRoot, repro, signal } = options;
  checkPath(repoDir);
  checkPath(checkoutRoot);
  checkSha(sha);
  signal?.throwIfAborted();
  if ((await git(repoDir, ["cat-file", "-t", sha], signal)).trim() !== "commit") throw new Error("Expected a commit object.");
  await mkdir(checkoutRoot, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(resolve(checkoutRoot), `checkout-${process.pid}-`));
  try {
    await exportCommit(repoDir, sha, dir, signal);
    const path = await checkoutModule(dir);
    await durableRepro(join(dir, "casefile_repro"), rewriteImports(repro.source, repro.modulePath, path ?? repro.modulePath));
    return { dir, modulePath: path };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
