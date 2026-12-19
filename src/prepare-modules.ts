import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { CrewGo } from "./crew-go.ts";
import { appendLine, durableWrite, repairJournal } from "./durable.ts";
import { runGo } from "./go-runner.ts";
import { checkPath, checkSha, git, gitBlob, releases } from "./history-git.ts";
import { pathWithin } from "./night-paths.ts";
import type { Target } from "./night-config.ts";
import { asRecord } from "./publish-values.ts";

interface Pair { mod: string; sum?: string }
const pairKey = ({ mod, sum }: Pair): string => `${mod}:${sum ?? ""}`;

async function manifestCommits({ repoDir, headSha }: Target, signal?: AbortSignal): Promise<string[]> {
  const tags = (await releases(repoDir, headSha, signal)).map(({ sha }) => sha);
  const anchors = [...new Set(tags.slice(0, 12))].filter((sha) => sha !== headSha);
  // Only commits that change a manifest can add a pair. Take the union of the twelve ranges, including off-chain releases.
  const ranges = await Promise.all(anchors.map(async (sha) => {
    const commits = await git(repoDir, ["log", "--first-parent", "--full-history", "--format=%H", headSha, `^${sha}`, "--", "go.mod", "go.sum"], signal);
    return commits.trim().split("\n").filter(Boolean);
  }));
  return [...new Set([headSha, ...tags, ...ranges.flat()])];
}

async function manifests(repoDir: string, sha: string, signal?: AbortSignal): Promise<Pair | undefined> {
  checkSha(sha);
  const listing = await git(repoDir, ["ls-tree", "-z", sha, "--", "go.mod", "go.sum"], signal);
  const files = new Map<string, string>();
  for (const row of listing.split("\0")) {
    const blob = /^100[67]\d\d blob ([a-f0-9]+)\t(go\.mod|go\.sum)$/.exec(row);
    if (!blob) continue;
    checkSha(blob[1]!);
    files.set(blob[2]!, blob[1]!);
  }
  const mod = files.get("go.mod");
  if (mod) return { mod, sum: files.get("go.sum") };
}

async function download(repoDir: string, pair: Pair, root: string, options: CrewGo): Promise<string | undefined> {
  const dir = mkdtempSync(join(root, "pair-"));
  try {
    durableWrite(join(dir, "go.mod"), await gitBlob(repoDir, pair.mod, options.signal));
    if (pair.sum) durableWrite(join(dir, "go.sum"), await gitBlob(repoDir, pair.sum, options.signal));
    const result = await runGo(["mod", "download", "all"], { ...options, dir, download: true });
    if (result.timedOut) return "timed out";
    if (result.exitCode !== 0) return "failed";
  } catch {
    options.signal?.throwIfAborted();
    return "failed";
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export async function prepareModules(target: Target, options: CrewGo, progress: (message: string) => void): Promise<void> {
  checkPath(options.cacheDir);
  const commits = await manifestCommits(target, options.signal);
  const pairs = new Map<string, Pair>();
  for (const sha of commits) {
    const pair = await manifests(target.repoDir, sha, options.signal);
    if (pair) pairs.set(pairKey(pair), pair);
    else if (sha === target.headSha) throw new Error(`${target.name}: no regular head go.mod to prepare.`);
  }
  const journal = pathWithin(options.cacheDir, "downloads.jsonl");
  const done = new Set(repairJournal(journal).map((row) => asRecord(row)?.pair));
  const pending = [...pairs].filter(([key]) => !done.has(key));
  const head = pairs.keys().next().value;
  const root = pathWithin(options.cacheDir, "download-work");
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { mode: 0o700 });
  let next = 0;
  let checked = pairs.size - pending.length;
  progress(`${target.name}: ${pairs.size} distinct module pairs; ${checked} already downloaded.`);
  async function worker(): Promise<void> {
    for (;;) {
      options.signal?.throwIfAborted();
      const item = pending[next++];
      if (!item) return;
      const [key, pair] = item;
      const result = await download(target.repoDir, pair, root, options);
      if (!result) appendLine(journal, JSON.stringify({ pair: key }));
      progress(`${target.name}: module pair ${++checked}/${pairs.size} [${pair.mod.slice(0, 10)}:${pair.sum?.slice(0, 10) ?? "no sum"}]: ${result ?? "downloaded"}${key === head ? " (head)" : ""}.`);
      if (result && key === head) throw new Error(`${target.name}: head Go dependency download ${result}.`);
    }
  }
  try {
    const workers = await Promise.allSettled(Array.from({ length: Math.min(options.concurrency, pending.length) }, worker));
    for (const outcome of workers) if (outcome.status === "rejected") throw outcome.reason;
  } finally { rmSync(root, { recursive: true, force: true }); }
}
