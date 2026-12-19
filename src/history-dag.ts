import { checkSha, git } from "./history-git.ts";
import type { Verdict } from "./verdict.ts";

interface Range {
  repoDir: string;
  good: string;
  bad: string;
  signal?: AbortSignal;
  check: (sha: string, remaining: number) => Promise<Verdict>;
  onRange?: (commits: readonly string[]) => void;
}

export async function narrowDag({ repoDir, good, bad, signal, check, onRange }: Range): Promise<{
  lastGood: string; firstBad: string; suspects: string[];
}> {
  let lastGood = good;
  let firstBad = bad;
  const skipped = new Set<string>();
  const latest = await git(repoDir, ["rev-list", "--topo-order", bad, "--not", good], signal);
  let commits = latest.trim().split("\n").filter(Boolean);
  commits.forEach(checkSha);
  onRange?.([good, ...commits.toReversed()]);
  while (true) {
    const next = commits.filter((sha) => sha !== firstBad && !skipped.has(sha));
    const sha = next[Math.floor(next.length / 2)];
    if (!sha) return { lastGood, firstBad, suspects: [...commits].reverse() };
    const verdict = await check(sha, commits.length);
    if (verdict.kind === "untestable") { skipped.add(sha); continue; }
    const output = await git(repoDir, ["rev-list", sha, "--not", good], signal);
    const ancestors = new Set(output.trim().split("\n"));
    if (verdict.kind === "good") lastGood = sha;
    else firstBad = sha;
    commits = commits.filter((commit) => ancestors.has(commit) === (verdict.kind === "bug"));
  }
}
