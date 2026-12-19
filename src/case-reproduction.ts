import { join } from "node:path";
import { CaseContext } from "./case-state.ts";
import type { Reproduction } from "./case-state.ts";
import { challengeRepro, readReport, runWorker } from "./crew-agents.ts";
import { freshCheckout, readRepro, snapshot } from "./crew-checkout.ts";
import type { Snapshot } from "./crew-checkout.ts";
import { clearHistoryCheckouts, reproAt } from "./crew-go.ts";
import { readJson, writeJson } from "./durable.ts";
import { findCulprit } from "./history.ts";
import { reproducePrompt } from "./prompts/crew.ts";

export async function readStep(ctx: CaseContext): Promise<void> {
  if (ctx.state.reading || ctx.state.outcome) return;
  ctx.transition("read");
  const { title, body } = ctx.state.report;
  const reading = await readReport(ctx.options.agents, { title, body });
  ctx.save(reading.decision === "cannot_tell" ? { reading, outcome: "cannot_tell", reason: reading.reason } : { reading });
}

async function tryRepro(ctx: CaseContext, attempt: number): Promise<{ repro?: Reproduction; feedback: string }> {
  const { options, state } = ctx;
  const worker = await runWorker(options.agents, `reproduce-${attempt}`, reproducePrompt({ report: state.report,
    reading: state.reading, feedback: state.feedback }), async (dir) => {
    const checkout = await freshCheckout(state.target.repoDir, state.target.headSha, dir, ctx.branch, options.signal);
    writeJson(join(dir, "before.json"), snapshot(checkout));
    return checkout;
  });
  let source: string;
  try { source = readRepro(worker.checkout, readJson<Snapshot>(join(worker.checkout, "..", "before.json"))!); }
  catch { return { feedback: "The worker did not create only a valid reproduction file." }; }
  const root = join(options.dir, "checkouts");
  const outputs: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const result = await ctx.once(`reproduce-${attempt}-go-${i}`, () => reproAt(state.target, state.target.headSha, source, root, options.go));
    outputs.push(result.output);
    if (result.verdict.kind !== "bug") return { feedback: `Reproduction check ${i} was ${result.verdict.kind}.\n${result.output}` };
  }
  return { repro: { source, output: outputs.join("\n") }, feedback: "" };
}

export async function reproduceStep(ctx: CaseContext, attempt: number): Promise<void> {
  const { state, options } = ctx;
  if (state.outcome || state.accepted || state.reproAttempt >= attempt) return;
  ctx.transition("reproduce");
  await clearHistoryCheckouts(join(options.dir, "checkouts"));
  const result = await ctx.once(`reproduction-${attempt}`, async () => {
    try { return await tryRepro(ctx, attempt); }
    catch (error) {
      options.signal?.throwIfAborted();
      if (error instanceof Error && error.name === "TirionError") return { feedback: "Reproducer could not finish this attempt." };
      throw error;
    }
  });
  const failure = !result.repro && attempt === 3;
  ctx.save({ ...result, repro: result.repro, reproAttempt: attempt,
    ...(failure && { outcome: state.disputed ? "reproduction_disputed" : "not_reproduced" }),
  });
  options.event("reproduce", result.repro ? `Attempt ${attempt}: bug in all three runs.` : `Attempt ${attempt}: rejected.`);
}

export async function challengeStep(ctx: CaseContext, attempt: number): Promise<void> {
  const { options, state } = ctx;
  if (state.outcome || state.accepted || !state.repro || state.reproAttempt !== attempt) return;
  ctx.transition("challenge");
  const { verdict, reason } = await challengeRepro(options.agents, attempt, { report: state.report, ...state.repro });
  if (verdict === "same_bug") ctx.save({ accepted: true });
  else if (verdict === "unsure" || state.disputed || attempt === 3) ctx.finish("reproduction_disputed", reason);
  else ctx.save({ repro: undefined, disputed: true, feedback: reason });
  options.event("challenge", verdict);
}

export async function historyStep(ctx: CaseContext): Promise<void> {
  const { state, options } = ctx;
  if (state.outcome || state.history) return;
  if (!state.accepted || !state.repro) throw new Error("No accepted reproduction.");
  ctx.transition("history");
  const root = join(options.dir, "checkouts");
  await clearHistoryCheckouts(root);
  const target = state.target;
  const source = state.repro.source;
  const history = await findCulprit({ repoDir: target.repoDir, headSha: target.headSha, repro: source,
    concurrency: options.go.concurrency, signal: options.signal, journalPath: join(options.dir, "history.jsonl"),
    async run(sha) {
      if (sha === target.headSha) return { kind: "bug" };
      return (await reproAt(target, sha, source, root, options.go)).verdict;
    },
    onEvent({ step, remaining, sha, verdict, cached }) {
      options.event("history", `Step ${step}, ${remaining} remaining, ${sha.slice(0, 7)} ${verdict.kind}${cached ? " (cached)" : ""}.`);
    },
  });
  ctx.save({ history, feedback: "" });
}
