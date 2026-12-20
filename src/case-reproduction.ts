import { dirname } from "node:path";
import { pathWithin } from "./night-paths.ts";
import { CaseContext } from "./case-state.ts";
import type { Reproduction } from "./case-state.ts";
import { challengeRepro, readReport, runWorker } from "./crew-agents.ts";
import { freshCheckout, readRepro, ReproContractError, snapshot } from "./crew-checkout.ts";
import type { Snapshot } from "./crew-checkout.ts";
import { clearHistoryCheckouts, reproAt } from "./crew-go.ts";
import { readJson, writeJson } from "./durable.ts";
import { findCulprit, unknownHistory } from "./history.ts";
import { reproducePrompt } from "./prompts/crew.ts";

export async function readStep(ctx: CaseContext): Promise<void> {
  if (ctx.state.reading || ctx.state.outcome) return;
  await ctx.transition("read");
  const { title, body } = ctx.state.report;
  const reading = await readReport(ctx.options.agents, { title, body });
  ctx.complete(reading.decision === "cannot_tell" ? { reading, outcome: "cannot_tell", reason: reading.reason } : { reading });
}

interface ReproAttempt { repro?: Reproduction; checked?: boolean; feedback: string; reason?: string }

async function tryRepro(ctx: CaseContext, attempt: number): Promise<ReproAttempt> {
  const { options, state } = ctx;
  const worker = await runWorker(options.agents, `reproduce-${attempt}`, reproducePrompt({ report: state.report,
    reading: state.reading, feedback: state.feedback }, state.target.moduleDir), async (dir) => {
    const checkout = await freshCheckout(state.target.repoDir, state.target.headSha, dir, ctx.branch, options.signal);
    writeJson(pathWithin(dir, "before.json"), snapshot(checkout));
    return checkout;
  });
  let source: string;
  try { source = readRepro(worker.checkout, readJson<Snapshot>(pathWithin(dirname(worker.checkout), "before.json"))!, state.target.moduleDir); }
  catch (error) {
    if (!(error instanceof ReproContractError)) throw error;
    return { feedback: error.message, reason: error.message };
  }
  const root = pathWithin(options.dir, "checkouts");
  const outputs: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const result = await ctx.once(`reproduce-${attempt}-go-${i}`, () => reproAt(state.target, state.target.headSha, source, root, options.go));
    outputs.push(result.output);
    if (result.verdict.kind !== "bug") {
      const reason = `Reproduction check ${i} was ${result.verdict.kind}.`;
      return { checked: true, reason, feedback: `${reason}\n${result.output}` };
    }
  }
  return { checked: true, repro: { source, output: outputs.join("\n") }, feedback: "" };
}

export async function reproduceStep(ctx: CaseContext, attempt: number): Promise<void> {
  const { state, options } = ctx;
  if (state.outcome || state.accepted || state.reproAttempt >= attempt) return;
  await ctx.transition("reproduce");
  await clearHistoryCheckouts(pathWithin(options.dir, "checkouts"));
  const result = await ctx.once(`reproduction-${attempt}`, () => tryRepro(ctx, attempt));
  const reproChecked = state.reproChecked || result.checked || Boolean(state.repro) || state.disputed;
  const reason = result.repro ? undefined : result.reason ?? "No valid reproduction file.";
  const outcome = state.disputed ? "reproduction_disputed" : reproChecked ? "not_reproduced" : "error";
  ctx.complete({ repro: result.repro, feedback: result.feedback, reason, reproChecked, reproAttempt: attempt,
    ...(!result.repro && attempt === 3 && { outcome }),
  }, attempt);
  options.event("reproduce", `Attempt ${attempt}: ${reason ?? "bug in all three runs."}`);
}

export async function challengeStep(ctx: CaseContext, attempt: number): Promise<void> {
  const { options, state } = ctx;
  if (state.outcome || state.accepted || !state.repro || state.reproAttempt !== attempt) return;
  await ctx.transition("challenge");
  const { verdict, reason } = await challengeRepro(options.agents, attempt, { report: state.report, ...state.repro });
  if (verdict === "same_bug") ctx.complete({ accepted: true }, attempt);
  else if (verdict === "unsure" || state.disputed || attempt === 3) ctx.complete({ outcome: "reproduction_disputed", reason }, attempt);
  else ctx.complete({ repro: undefined, disputed: true, feedback: reason }, attempt);
  options.event("challenge", verdict);
}

export async function historyStep(ctx: CaseContext): Promise<void> {
  const { state, options } = ctx;
  if (state.outcome || state.history) return;
  if (!state.accepted || !state.repro) throw new Error("No accepted reproduction.");
  await ctx.transition("history");
  const root = pathWithin(options.dir, "checkouts");
  await clearHistoryCheckouts(root);
  const target = state.target;
  const source = state.repro.source;
  let bisectStep = 0;
  let untestable = 0;
  const flush = () => {
    if (untestable > 3) options.event("history", `${untestable - 3} more releases untestable.`);
    untestable = 0;
  };
  const history = await findCulprit({ repoDir: target.repoDir, headSha: target.headSha, repro: source, moduleDir: target.moduleDir,
    concurrency: options.go.concurrency, signal: options.signal, journalPath: pathWithin(options.dir, "history.jsonl"),
    async run(sha) {
      if (sha === target.headSha) return { kind: "bug" };
      await options.pace?.();
      return (await reproAt(target, sha, source, root, options.go)).verdict;
    },
    onRange(range) { options.event("history", "Recorded the bisect range.", { range }); },
    onEvent(bisect) {
      const { phase, remaining, sha, tag, verdict, cached } = bisect;
      if (phase === "release" && verdict.kind === "untestable") untestable++;
      else flush();
      const short = sha.slice(0, 7);
      let label = `head ${short}`;
      if (phase === "release") label = `release ${tag}`;
      if (phase === "bisect") label = `bisect step ${++bisectStep}, ${remaining} commits left, ${short}`;
      options.event("history", `${label} ${verdict.kind}${cached ? " (cached)" : ""}`, { bisect, journalOnly: untestable > 3 });
    },
  });
  flush();
  if (history.kind === "history_unknown") options.event("history", unknownHistory(history.untestableReleases));
  ctx.complete({ history, feedback: "" });
}
