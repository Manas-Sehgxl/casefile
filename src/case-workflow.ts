import { pathWithin } from "./night-paths.ts";
import { AgentWorkflowRunner, OmegaRuntime, ToolRegistry, defineWorkflow, inputStep, outputStep, tool, toolStep } from "@future-agi/omega-core";
import type { AgentWorkflowCheckpoint } from "@future-agi/omega-core";
import { CaseContext } from "./case-state.ts";
import type { CaseOptions, CaseState } from "./case-state.ts";
import { fixStep, verifyStep } from "./case-fix.ts";
import { gateSteps, recheckGate } from "./case-gate.ts";
import { challengeStep, historyStep, readStep, reproduceStep } from "./case-reproduction.ts";
import { readJson, writeJson } from "./durable.ts";

export async function runCase(options: CaseOptions): Promise<CaseState> {
  const ctx = new CaseContext(options);
  await recheckGate(ctx);
  if (ctx.state.outcome) return ctx.state;
  ctx.save({});
  const tools = new ToolRegistry();
  const steps = [inputStep()];
  let stepError: unknown;
  function add(name: string, run: () => Promise<void>): void {
    tools.register(tool({ name, description: `Run the ${name} case step.`, inputSchema: {}, async execute() {
      options.signal?.throwIfAborted();
      try { await run(); }
      catch (error) { stepError = error; throw error; }
      return true;
    } }));
    steps.push(toolStep(name, name));
  }
  const late = ctx.state.lateGate;
  if (!late) {
    add("read", () => readStep(ctx));
    for (let i = 1; i <= 3; i++) {
      add(`reproduce_${i}`, () => reproduceStep(ctx, i));
      add(`challenge_${i}`, () => challengeStep(ctx, i));
    }
    add("history", () => historyStep(ctx));
  }
  const gate = gateSteps(ctx);
  for (let i = (late?.attempt ?? 0) + 1; i <= 3; i++) {
    add(`fix_${i}`, () => fixStep(ctx, i));
    add(`verify_${i}`, () => verifyStep(ctx, i));
    add(`gate_${i}`, () => gate.evaluate(i));
  }
  add("finish", gate.finish);
  steps.push(outputStep());
  const { workflow } = defineWorkflow({ id: "casefile-case-v1", name: "Casefile case", steps });
  // A late rejection starts only the remaining attempts; the finished checkpoint stays intact.
  const path = pathWithin(options.dir, late ? `checkpoint-recheck-${late.at}.json` : "checkpoint.json");
  const checkpoint = readJson<AgentWorkflowCheckpoint>(path);
  const runner = new AgentWorkflowRunner({ runtime: new OmegaRuntime({ tools }), journal: false, durability: "sync",
    onCheckpoint(value) { if (value.phase !== "failed") writeJson(path, value); },
  });
  const input = { input: { caseId: options.id }, signal: options.signal };
  const result = checkpoint ? await runner.resume(workflow, input, { checkpoint }) : await runner.run(workflow, input);
  options.signal?.throwIfAborted();
  if (stepError !== undefined) throw stepError;
  if (result.status !== "succeeded" || !ctx.state.outcome) throw new Error("The case workflow did not finish.");
  return ctx.state;
}
