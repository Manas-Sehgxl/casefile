import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Candidate, CaseContext, CaseState } from "./case-state.ts";
import { runWorker } from "./crew-agents.ts";
import { commitFix, copyFix, crewGit, fixChanges, freshCheckout, installRepro, snapshot } from "./crew-checkout.ts";
import type { Snapshot } from "./crew-checkout.ts";
import { fullSuite, go, regressionName, reproRun, testFailures } from "./crew-go.ts";
import { readJson, writeJson } from "./durable.ts";
import { newVetFindings, vetFindings } from "./go-vet.ts";
import { unknownHistory } from "./history.ts";
import { pathWithin } from "./night-paths.ts";
import { moduleFile, moduleRelative } from "./module-dir.ts";
import { fixPrompt } from "./prompts/crew.ts";
import { writeRegression } from "./regression.ts";

async function origin(ctx: CaseContext): Promise<string> {
  const { state, options } = ctx;
  if (state.history?.kind === "always_broken") return "The bug appeared in the oldest release tested.";
  if (state.history?.kind === "history_unknown") return unknownHistory(state.history.untestableReleases);
  if (state.history?.kind !== "culprit") return "No single culprit established.";
  return (await crewGit(state.target.repoDir, ["show", "--format=short", "--no-ext-diff", "--no-textconv", state.history.sha, "--"], options.signal)).slice(0, 20_000);
}

async function candidate(ctx: CaseContext, attempt: number): Promise<{ candidate?: Candidate; feedback?: string }> {
  const { state, options } = ctx;
  const repro = state.repro!;
  const { moduleDir } = state.target;
  const prompt = fixPrompt({ report: state.report, ...repro, origin: await origin(ctx), feedback: state.feedback }, moduleDir);
  const { checkout } = await runWorker(options.agents, `fix-${attempt}`, prompt, async (dir) => {
    const work = await freshCheckout(state.target.repoDir, state.target.headSha, dir, ctx.branch, options.signal);
    installRepro(work, repro.source, moduleDir);
    writeJson(join(dir, "before.json"), snapshot(work));
    return work;
  });
  const before = readJson<Snapshot>(join(dirname(checkout), "before.json"))!;
  const after = snapshot(checkout);
  let changes: string[];
  try { changes = fixChanges(before, after, moduleDir); }
  catch (error) { return { feedback: error instanceof Error ? error.message : "Fix violated the file contract." }; }
  const special = changes.some((name) => name.endsWith(".go") && !name.endsWith("_test.go") && Object.hasOwn(after, name)
    && /CASEFILE_BUG:|casefile_repro|TestCasefileRepro/.test(readFileSync(join(checkout, name), "utf8")));
  if (special) return { feedback: "Library code refers to the reproduction directly." };
  const root = pathWithin(options.dir, `candidate-${attempt}`);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { mode: 0o700 });
  const dir = await freshCheckout(state.target.repoDir, state.target.headSha, root, ctx.branch, options.signal);
  copyFix(checkout, dir, changes, after);
  const regression = writeRegression(dir, before, repro.source, state.report, moduleDir);
  const sha = await commitFix(dir, state.target.githubRepo, options.signal);
  return { candidate: { dir, sha, changes, regression } };
}

export function rejectFix(ctx: CaseContext, attempt: number, findings: string, gateSummary?: string, lateGate?: CaseState["lateGate"]): void {
  ctx.complete({ candidate: undefined, verified: false, feedback: findings, reason: findings.split("\n", 1)[0],
    ...(lateGate && { lateGate, step: "gate", gatePassed: undefined, outcome: undefined }),
    attempts: [...ctx.state.attempts, findings],
    ...(gateSummary && { gateFailures: [...(ctx.state.gateFailures ?? []), gateSummary] }),
    ...(attempt >= 3 && { outcome: "fix_failed" as const }),
  }, attempt);
}

export async function fixStep(ctx: CaseContext, attempt: number): Promise<void> {
  const { state, options } = ctx;
  if (state.outcome || state.verified || state.fixAttempt >= attempt) return;
  await ctx.transition("fix");
  const result = await ctx.once(`candidate-result-${attempt}`, () => candidate(ctx, attempt));
  const reason = result.candidate ? undefined : result.feedback ?? "No fix candidate.";
  if (result.candidate) ctx.complete({ candidate: result.candidate, fixAttempt: attempt, fixChecked: true, verified: false, reason }, attempt);
  else if (reason) {
    ctx.complete({ candidate: undefined, verified: false, fixAttempt: attempt, feedback: reason, reason, attempts: [...state.attempts, reason],
      ...(attempt === 3 && { outcome: state.fixChecked ? "fix_failed" : "error" }),
    }, attempt);
  }
  options.event("fix", `Attempt ${attempt}: ${reason ?? "candidate built."}`);
}

async function withCandidate<T>(ctx: CaseContext, name: string, run: (dir: string) => Promise<T>): Promise<T> {
  return ctx.once(name, async () => {
    const candidate = ctx.state.candidate!;
    const root = pathWithin(ctx.options.dir, name);
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { mode: 0o700 });
    const dir = await freshCheckout(candidate.dir, candidate.sha, root, ctx.branch, ctx.options.signal);
    try { return await run(dir); } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

async function verify(ctx: CaseContext, attempt: number): Promise<string> {
  const { moduleDir } = ctx.state.target;
  const options = { ...ctx.options.go, moduleDir };
  const regression = ctx.state.candidate!.regression ?? { dir: moduleFile(moduleDir, "casefile_repro"), name: regressionName };
  const pkg = moduleRelative(moduleDir, regression.dir);
  if (!pkg) throw new Error("Regression test is outside the Go module.");
  for (let i = 1; i <= 3; i++) {
    const result = await withCandidate(ctx, `verify-repro-${attempt}-${i}`, (dir) => reproRun(dir, options, regression.name, pkg));
    if (result.verdict.kind !== "good") return `Fixed reproduction check ${i} was ${result.verdict.kind}.\n${result.output}`;
  }
  const baseline = await ctx.options.baseline();
  const vet = await withCandidate(ctx, `vet-json-${attempt}`, (dir) => go(["vet", "-json", "./..."], dir, options));
  let newFindings: string[];
  try { newFindings = newVetFindings(baseline.vet, vetFindings(vet, moduleDir)); }
  catch (error) {
    if (!(error instanceof Error)) throw error;
    return `${ctx.state.target.name}: ${error.message}`;
  }
  if (newFindings.length) return `New go vet findings:\n${newFindings.slice(0, 30).join("\n")}`;
  const suite = await withCandidate(ctx, `suite-${attempt}`, (dir) => fullSuite(dir, options));
  let failures: string[];
  try { failures = testFailures(suite); }
  catch { return "Full test suite did not complete with usable output."; }
  const newFailures = failures.filter((name) => !baseline.failures.includes(name));
  return newFailures.length ? `New test failures:\n${newFailures.slice(0, 30).join("\n")}` : "";
}

export async function verifyStep(ctx: CaseContext, attempt: number): Promise<void> {
  const { state, options } = ctx;
  if (state.outcome || state.verified || state.fixAttempt !== attempt || !state.candidate) return;
  await ctx.transition("verify");
  const feedback = await verify(ctx, attempt);
  if (feedback) rejectFix(ctx, attempt, feedback);
  else ctx.complete({ verified: true }, attempt);
  options.event("verify", `Attempt ${attempt}: ${feedback ? ctx.state.reason : "passed."}`);
}
