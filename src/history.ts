import { checkSha, git, releases } from "./history-git.ts";
import type { Release } from "./history-git.ts";
import { narrowDag } from "./history-dag.ts";
import { openJournal } from "./history-journal.ts";
import { readModuleDir } from "./module-dir.ts";
import type { Verdict } from "./verdict.ts";

export interface HistoryEvent {
  type: "bisect_step";
  phase: "head" | "release" | "bisect";
  step: number;
  remaining: number;
  sha: string;
  tag?: string;
  verdict: Verdict;
  cached: boolean;
  window?: readonly [string, string];
}

export interface HistoryOptions {
  repoDir: string;
  headSha: string;
  repro: string;
  moduleDir?: string;
  run: (sha: string) => Promise<Verdict> | Verdict;
  journalPath: string;
  signal?: AbortSignal;
  onEvent?: (event: HistoryEvent) => void;
  onRange?: (commits: readonly string[]) => void;
  concurrency?: number;
}

export type HistoryResult = { steps: number } & (
  | { kind: "culprit"; sha: string; subject: string; authorDate: string; lastGood: string }
  | { kind: "suspects"; suspects: string[]; lastGood: string; firstBad: string; reason?: string }
  | { kind: "always_broken"; oldestBad: Release; olderUntestable: number }
  | { kind: "history_unknown"; untestableReleases: number }
  | { kind: "not_reproduced"; sha: string; verdict: Verdict }
);

type Observation = { verdict: Verdict; cached: boolean };
type Scan = { good: Release; bad: Release } | { oldestBad?: Release; olderUntestable: number };

export function unknownHistory(untestableReleases: number): string {
  const releases = untestableReleases === 1 ? "release" : "releases";
  return `History unknown: no older release could be tested (${untestableReleases} untestable ${releases}).`;
}

async function scanReleases(
  tags: Release[], headSha: string, concurrency: number,
  observe: (sha: string) => Promise<Observation>,
  report: (phase: "release", sha: string, observation: Observation, remaining: number, tag: string) => void,
): Promise<Scan> {
  let oldestBad: Release | undefined;
  let olderUntestable = 0;
  for (let offset = 0; offset < tags.length; offset += concurrency) {
    const batch = tags.slice(offset, offset + concurrency);
    const pending = batch.map(({ sha }) => observe(sha));
    const drained = Promise.allSettled(pending);
    // Drain speculative checks even on abort so their completed verdicts are durable before closing the journal.
    try {
      for (const [i, release] of batch.entries()) {
        const observation = await pending[i]!;
        report("release", release.sha, observation, tags.length - offset - i - 1, release.tag);
        if (observation.verdict.kind === "good") return { good: release, bad: oldestBad ?? { tag: "HEAD", sha: headSha } };
        if (observation.verdict.kind === "bug") {
          oldestBad = release;
          olderUntestable = 0;
        } else {
          olderUntestable++;
        }
      }
    } finally {
      await drained;
    }
  }
  return { oldestBad, olderUntestable };
}

function midpoint(lo: number, hi: number, skipped: Set<number>): number | undefined {
  const mid = Math.floor((lo + hi) / 2);
  for (let distance = 0; distance < hi - lo; distance++) {
    const left = mid - distance;
    const right = mid + distance;
    if (left > lo && !skipped.has(left)) return left;
    if (right > lo && right < hi && !skipped.has(right)) return right;
  }
}

async function narrow(
  commits: string[],
  check: (sha: string, remaining: number, window?: HistoryEvent["window"]) => Promise<Verdict>,
): Promise<{ lastGood: string; suspects: string[] }> {
  let lo = 0;
  let hi = commits.length - 1;
  const skipped = new Set<number>();
  for (;;) {
    const mid = midpoint(lo, hi, skipped);
    if (mid === undefined) return { lastGood: commits[lo]!, suspects: commits.slice(lo + 1, hi + 1) };
    const verdict = await check(commits[mid]!, hi - lo, [commits[lo + 1]!, commits[hi]!]);
    if (verdict.kind === "good") lo = mid;
    else if (verdict.kind === "bug") hi = mid;
    else skipped.add(mid);
  }
}

export async function findCulprit(options: HistoryOptions): Promise<HistoryResult> {
  const { repoDir, headSha, repro, run, journalPath, signal, onEvent, concurrency = 3 } = options;
  signal?.throwIfAborted();
  checkSha(headSha);
  if (typeof repro !== "string" || !repro.trim()) throw new Error("Expected reproduction source.");
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error("Invalid release concurrency (expected 1–16).");
  if ((await git(repoDir, ["cat-file", "-t", headSha], signal)).trim() !== "commit") throw new Error("Expected a head commit.");
  const moduleDir = readModuleDir(options.moduleDir);
  const journal = openJournal(journalPath, moduleDir === "." ? repro : `${moduleDir}\0${repro}`);
  const active = new Map<string, Promise<Verdict>>();
  let steps = 0;
  async function observe(sha: string): Promise<Observation> {
    signal?.throwIfAborted();
    const known = journal.known.get(sha);
    if (known) return { verdict: known, cached: true };
    const running = active.get(sha);
    if (running) return { verdict: await running, cached: true };
    const pending = Promise.resolve().then(() => run(sha)).then((verdict) => {
      journal.append(sha, verdict);
      return journal.known.get(sha)!;
    });
    active.set(sha, pending);
    try { return { verdict: await pending, cached: false }; } finally { active.delete(sha); }
  }
  function report(phase: HistoryEvent["phase"], sha: string, observation: Observation, remaining: number, tag?: string, window?: HistoryEvent["window"]): void {
    signal?.throwIfAborted();
    steps++;
    onEvent?.({ type: "bisect_step", phase, step: steps, remaining, sha, ...observation, ...(tag && { tag }), ...(window && { window }) });
    signal?.throwIfAborted();
  }
  try {
    const head = await observe(headSha);
    report("head", headSha, head, 0);
    if (head.verdict.kind !== "bug") return { kind: "not_reproduced", sha: headSha, verdict: head.verdict, steps };
    const tags = (await releases(repoDir, headSha, signal)).filter(({ sha }) => sha !== headSha);
    const scan = await scanReleases(tags, headSha, concurrency, observe, report);
    if (!("good" in scan)) {
      return scan.oldestBad ? { kind: "always_broken", oldestBad: scan.oldestBad, olderUntestable: scan.olderUntestable, steps }
        : { kind: "history_unknown", untestableReleases: scan.olderUntestable, steps };
    }
    const firstParent = (await git(repoDir, ["rev-list", "--first-parent", scan.bad.sha], signal)).trim().split("\n");
    firstParent.forEach(checkSha);
    const start = firstParent.indexOf(scan.good.sha);
    const check = async (sha: string, remaining: number, window?: HistoryEvent["window"]): Promise<Verdict> => {
      const observation = await observe(sha);
      report("bisect", sha, observation, remaining, undefined, window);
      return observation.verdict;
    };
    const linear = start >= 1 ? firstParent.slice(0, start + 1).reverse() : undefined;
    if (linear) options.onRange?.(linear);
    const range = linear ? await narrow(linear, check)
      : await narrowDag({ repoDir, good: scan.good.sha, bad: scan.bad.sha, signal, check, onRange: options.onRange });
    const { lastGood, suspects } = range;
    const sha = suspects[0];
    if (suspects.length !== 1 || !sha) return { kind: "suspects", suspects, lastGood, firstBad: suspects.at(-1) ?? scan.bad.sha, steps };
    const [authorDate = "", subject = ""] = (await git(repoDir, ["show", "-s", "--format=%aI%n%s", sha], signal)).trimEnd().split("\n");
    return { kind: "culprit", sha, subject, authorDate, lastGood, steps };
  } finally {
    journal.close();
  }
}
