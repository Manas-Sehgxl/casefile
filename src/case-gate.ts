import type { CaseContext } from "./case-state.ts";
import { rejectFix } from "./case-fix.ts";
import { buildPrBody } from "./pr-body.ts";
import type { PrBodyOptions } from "./pr-body.ts";
import { formatFindings, summarizeGateFailure, waitForGate } from "./sonar.ts";
import type { GatePass, GateResult } from "./sonar.ts";

const pending: GateResult = { status: "unavailable", reason: "Awaiting analysis for this commit." };

function origin(ctx: CaseContext): PrBodyOptions["origin"] {
  const history = ctx.state.history;
  if (history?.kind === "culprit") return { kind: "commit", sha: history.sha, summary: history.subject };
  if (history?.kind === "history_unknown") return history;
  return { kind: history?.kind === "always_broken" ? "always-broken" : "unknown" };
}

function body(ctx: CaseContext, gate: GateResult): string {
  const { report, target, candidate, attempts } = ctx.state;
  return buildPrBody({ report: { reference: `${target.githubRepo}#${report.number}`, summary: report.title },
    failure: `${candidate?.regression?.name ?? "TestReportedRegression"} reports the issue on the original head.`, origin: origin(ctx),
    changes: candidate?.changes.join(", ") ?? "", gate,
    tests: ["Reproduction (3 runs)", "go vet", "Full suite against baseline"].map((name) => ({ name, status: "passed" })),
    attempts: attempts.map((_attempt, i) => `Attempt ${i + 1} was rejected.`),
  });
}

async function gate(ctx: CaseContext): Promise<GateResult> {
  const { state, options } = ctx;
  const publisher = options.publisher!;
  const pr = state.pr!;
  const headSha = state.candidate!.sha;
  let started = false;
  return waitForGate({ projectKey: state.target.sonarProjectKey, pullRequest: pr.number, headSha,
    timeoutMs: options.config.timeouts.gateMs, pollMs: options.config.timeouts.pollMs, signal: options.signal, fetch: options.fetch,
    githubCheck: (sha, signal) => publisher.githubCheck(pr, sha, signal),
    onActivity(activity) {
      if (!started && activity === "waiting") {
        started = true;
        options.event("gate", "Waiting for the quality gate.", { activity });
      } else options.event("gate", "Gate poll activity changed.", { activity, journalOnly: true });
    },
    onHeartbeat: (activity) => options.event("gate", "Still waiting for the quality gate.", { activity }),
  });
}

export function gateSteps(ctx: CaseContext) {
  let proof: GatePass | undefined;
  async function evaluate(attempt: number): Promise<void> {
    const { state, options } = ctx;
    if (state.outcome || state.gatePassed || !state.verified || state.fixAttempt !== attempt || !state.candidate) return;
    await ctx.transition("gate");
    if (!options.config.publish) {
      if (!state.completions?.includes(`gate-${attempt}`)) ctx.complete({}, attempt);
      options.event("gate", "Dry run: no push, pull request, or gate.");
      return;
    }
    const publisher = options.publisher!;
    const candidate = state.candidate;
    await ctx.once(`push-${attempt}`, async () => {
      await publisher.pushFix({ repoDir: candidate.dir, branch: ctx.branch, baseSha: state.target.headSha, expectedHead: candidate.sha });
      return true;
    });
    const pr = await ctx.once(`draft-${attempt}`, () => publisher.ensureDraftPr({ repo: state.target.githubRepo,
      branch: ctx.branch, title: `${options.id}: ${state.report.title.replace(/[#＃]/g, "")}`, body: body(ctx, pending),
    }));
    if (pr.state !== "open" || !pr.draft) throw new Error("Expected an open draft pull request for this case.");
    ctx.save({ pr });
    const result = await ctx.once(`gate-result-${attempt}`, async () => {
      const checked = await gate(ctx);
      options.signal?.throwIfAborted();
      if (checked.status === "passed") proof = checked;
      return { status: checked.status, findings: formatFindings(checked),
        summary: checked.status === "failed" ? summarizeGateFailure(checked) : undefined };
    });
    if (result.status === "failed") {
      const summary = result.summary ?? result.findings.split("\n")[1]?.replace(/^- /, "") ?? "no condition details";
      options.event("gate", `Attempt ${attempt}: failed. Gate failed: ${summary}`);
      rejectFix(ctx, attempt, result.findings, summary);
    } else {
      options.event("gate", `Attempt ${attempt}: ${result.status}.`);
      if (result.status === "passed") ctx.complete({ gatePassed: true }, attempt);
      else ctx.complete({ outcome: "gate_unavailable", reason: result.findings }, attempt);
    }
  }

  async function finish(): Promise<void> {
    const { options, state } = ctx;
    if (state.outcome) return;
    await ctx.transition("finish");
    if (!options.config.publish && state.verified) {
      ctx.finish("fix_unchecked", "Dry run: verified locally; gate skipped.");
      return;
    }
    if (!state.gatePassed) { ctx.finish("fix_failed"); return; }
    await ctx.once("ready", async () => {
      const result = proof ?? await gate(ctx);
      options.signal?.throwIfAborted();
      if (result.status === "failed") options.event("gate", `Gate failed on recheck: ${summarizeGateFailure(result)}`);
      else if (!proof) options.event("gate", `Gate recheck: ${result.status}.`);
      if (result.status !== "passed") return { status: result.status, findings: formatFindings(result) };
      const publisher = options.publisher!;
      const pr = state.pr!;
      await publisher.updatePr(pr, { body: body(ctx, result) });
      await publisher.markReady(pr, state.candidate!.sha, result);
      return { status: result.status, findings: "" };
    }).then(({ status, findings }) => {
      if (status === "passed") ctx.finish("fixed");
      else if (status === "unavailable") ctx.finish("gate_unavailable", findings);
      else ctx.finish("fix_failed", findings);
    });
  }

  return { evaluate, finish };
}
