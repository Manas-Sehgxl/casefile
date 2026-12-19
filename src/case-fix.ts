import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import type { Candidate, CaseContext } from "./case-state.ts";
import { runWorker } from "./crew-agents.ts";
import { commitFix, copyFix, crewGit, fixChanges, freshCheckout, installRepro, snapshot } from "./crew-checkout.ts";
import type { Snapshot } from "./crew-checkout.ts";
import { fullSuite, go, regressionName, reproRun, testFailures } from "./crew-go.ts";
import { readJson, writeJson } from "./durable.ts";
import { fixPrompt } from "./prompts/crew.ts";
import { TirionError } from "./tirion.ts";

async function origin(ctx: CaseContext): Promise<string> {
  const { state, options } = ctx;
  if (state.history?.kind === "always_broken") return "always broken";
  if (state.history?.kind !== "culprit") return "No single culprit established.";
  return (await crewGit(state.target.repoDir, ["show", "--format=short", "--no-ext-diff", "--no-textconv", state.history.sha, "--"], options.signal)).slice(0, 20_000);
}

async function candidate(ctx: CaseContext, attempt: number): Promise<{ candidate?: Candidate; feedback?: string }> {
  const { state, options } = ctx;
  const repro = state.repro!;
  const prompt = fixPrompt({ report: state.report, ...repro, origin: await origin(ctx), feedback: state.feedback });
  let checkout: string;
  try {
    ({ checkout } = await runWorker(options.agents, `fix-${attempt}`, prompt, async (dir) => {
      const work = await freshCheckout(state.target.repoDir, state.target.headSha, dir, ctx.branch, options.signal);
      installRepro(work, repro.source);
      writeJson(join(dir, "before.json"), snapshot(work));
      return work;
    }));
  } catch (error) {
    if (error instanceof TirionError && !options.signal?.aborted) return { feedback: "Fixer could not finish this attempt." };
    throw error;
  }
  const before = readJson<Snapshot>(join(dirname(checkout), "before.json"))!;
  const after = snapshot(checkout);
  let changes: string[];
  try { changes = fixChanges(before, after); }
  catch (error) { return { feedback: error instanceof Error ? error.message : "Fix violated the file contract." }; }
  const special = changes.some((name) => name.endsWith(".go") && !name.endsWith("_test.go") && Object.hasOwn(after, name)
    && /CASEFILE_BUG:|casefile_repro|TestCasefileRepro/.test(readFileSync(join(checkout, name), "utf8")));
  if (special) return { feedback: "Library code refers to the reproduction directly." };
  const root = join(options.dir, `candidate-${attempt}`);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { mode: 0o700 });
  const dir = await freshCheckout(state.target.repoDir, state.target.headSha, root, ctx.branch, options.signal);
  copyFix(checkout, dir, changes, after, repro.source);
  const sha = await commitFix(dir, state.target.githubRepo, options.signal);
  return { candidate: { dir, sha, changes } };
}

export function rejectFix(ctx: CaseContext, attempt: number, findings: string): void {
  ctx.save({ candidate: undefined, verified: false, feedback: findings, attempts: [...ctx.state.attempts, findings],
    ...(attempt >= 3 && { outcome: "fix_failed" as const }),
  });
}

export async function fixStep(ctx: CaseContext, attempt: number): Promise<void> {
  const { state, options } = ctx;
  if (state.outcome || state.gatePassed || state.fixAttempt >= attempt) return;
  ctx.transition("fix");
  const result = await ctx.once(`candidate-result-${attempt}`, () => candidate(ctx, attempt));
  if (result.candidate) ctx.save({ candidate: result.candidate, fixAttempt: attempt, verified: false });
  else {
    const feedback = result.feedback ?? "No fix candidate.";
    ctx.save({ candidate: undefined, verified: false, fixAttempt: attempt, feedback, attempts: [...state.attempts, feedback],
      ...(attempt === 3 && { outcome: "fix_failed" as const }),
    });
  }
  options.event("fix", `Attempt ${attempt}: ${result.candidate ? "candidate built" : "rejected"}.`);
}

async function withCandidate<T>(ctx: CaseContext, name: string, run: (dir: string) => Promise<T>): Promise<T> {
  return ctx.once(name, async () => {
    const candidate = ctx.state.candidate!;
    const root = join(ctx.options.dir, name);
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { mode: 0o700 });
    const dir = await freshCheckout(candidate.dir, candidate.sha, root, ctx.branch, ctx.options.signal);
    try { return await run(dir); } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

async function verify(ctx: CaseContext, attempt: number): Promise<string> {
  for (let i = 1; i <= 3; i++) {
    const result = await withCandidate(ctx, `verify-repro-${attempt}-${i}`, (dir) => reproRun(dir, ctx.options.go, regressionName));
    if (result.verdict.kind !== "good") return `Fixed reproduction check ${i} was ${result.verdict.kind}.\n${result.output}`;
  }
  const dirs = new Set(ctx.state.candidate!.changes.filter((name) => name.endsWith(".go")).map(posix.dirname));
  dirs.add("casefile_repro");
  const vet = await withCandidate(ctx, `vet-${attempt}`, (dir) => go(["vet", ...[...dirs].map((name) => `./${name}`)], dir, ctx.options.go));
  if (vet.exitCode !== 0 || vet.timedOut) return `go vet failed.\n${vet.output.slice(-12_000)}`;
  const baseline = await ctx.options.baseline();
  const suite = await withCandidate(ctx, `suite-${attempt}`, (dir) => fullSuite(dir, ctx.options.go));
  let failures: string[];
  try { failures = testFailures(suite); }
  catch { return "Full test suite did not complete with usable output."; }
  const newFailures = failures.filter((name) => !baseline.failures.includes(name));
  return newFailures.length ? `New test failures:\n${newFailures.slice(0, 30).join("\n")}` : "";
}

export async function verifyStep(ctx: CaseContext, attempt: number): Promise<void> {
  const { state, options } = ctx;
  if (state.outcome || state.verified || state.fixAttempt !== attempt || !state.candidate) return;
  ctx.transition("verify");
  const feedback = await verify(ctx, attempt);
  if (feedback) rejectFix(ctx, attempt, feedback);
  else ctx.save({ verified: true });
  options.event("verify", `Attempt ${attempt}: ${feedback ? "failed" : "passed"}.`);
}
