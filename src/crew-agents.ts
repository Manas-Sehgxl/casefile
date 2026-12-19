import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FileSubagentSessionStore, LocalSandbox, SubagentSupervisor, runAgent } from "@future-agi/omega-core";
import { missing, readJson, writeJson } from "./durable.ts";
import { program } from "./programs.ts";
import { reader, skeptic, untrusted } from "./prompts/crew.ts";
import { TirionError, readTirionResult, runTirion, tirionArgs, tirionEnv } from "./tirion.ts";
import type { TirionOptions, TirionResult, TirionUsage } from "./tirion.ts";
import { createTirionModel } from "./tirion-model.ts";

export interface AgentOptions {
  dir: string;
  askMs: number;
  workMs: number;
  signal?: AbortSignal;
  wait: (ms: number) => Promise<unknown>;
  note: (message: string, mode: "work" | "waiting") => void;
  usage: (id: string, usage: TirionUsage) => void;
}

export interface Reading {
  decision: "actionable" | "cannot_tell";
  reason: string;
  expected: string;
  actual: string;
  snippet: string;
}

export interface Challenge {
  verdict: "same_bug" | "different_bug" | "unsure";
  reason: string;
}

const string = { type: "string" };
const choices = (values: readonly string[]) => ({ type: "string", enum: values });
const reads = ["actionable", "cannot_tell"] as const;
const verdicts = ["same_bug", "different_bug", "unsure"] as const;

function objectSchema(properties: Record<string, unknown>) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

function fields(text: string, keys: readonly string[]): Record<string, string> {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected an agent response object.");
  const value = parsed as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => {
    const field = value[key];
    if (typeof field !== "string") throw new Error(`Invalid agent response field: ${key}.`);
    return [key, field.slice(0, 16_000)];
  }));
}

function oneOf<T extends string>(value: string, allowed: readonly T[]): T {
  const matched = allowed.find((entry) => entry === value);
  if (matched === undefined) throw new Error("Invalid agent decision.");
  return matched;
}

function recovered(path: string, mode: TirionOptions["mode"]): TirionResult | undefined {
  try { return readTirionResult(readFileSync(path, "utf8"), "", undefined, null, 0, mode); }
  catch (error) { if (!missing(error) && (!(error instanceof TirionError) || error.kind === "refused")) throw error; }
}

function pauseFor(error: unknown, ordinal: number): number | undefined {
  if (!(error instanceof TirionError)) return;
  const multiplier = 2 ** Math.min(15, ordinal);
  if (error.kind === "connection_lost") return Math.min(60_000, 1_000 * multiplier);
  if (error.kind === "plan_limit_reached") return error.resetAfterMs ?? Math.min(1_800_000, 30_000 * multiplier);
}

export async function retryAgent<T>(options: AgentOptions, invoke: () => Promise<T>): Promise<T> {
  for (let ordinal = 0; ; ordinal++) {
    options.signal?.throwIfAborted();
    try { return await invoke(); }
    catch (error) {
      options.signal?.throwIfAborted();
      const wait = pauseFor(error, ordinal);
      if (wait === undefined) throw error;
      const cause = error instanceof TirionError && error.kind === "plan_limit_reached" ? "Model plan limit reached." : "Model connection lost.";
      const delay = wait < 60_000 ? `${wait} ms` : `${Math.ceil(wait / 60_000)} min`;
      options.note(`${cause} Retrying in ${delay}.`, "waiting");
      await options.wait(Math.min(wait, 2_147_483_647));
      options.note("Model wait ended.", "work");
    }
  }
}

export async function journaledResult(
  options: Pick<AgentOptions, "dir" | "usage" | "note">, id: string, mode: TirionOptions["mode"],
  run: (dir: string, resultFile: string) => Promise<TirionResult>,
): Promise<TirionResult> {
  const done = join(options.dir, `${id}.json`);
  const started = join(options.dir, `${id}-running.json`);
  const refused = join(options.dir, `${id}-refused.json`);
  if (readJson<boolean>(refused)) throw new TirionError("refused", "The model provider refused the request.");
  let result = readJson<TirionResult>(done);
  try {
    const previous = readJson<string>(started);
    if (!result && previous) {
      result = recovered(join(previous, "result.json"), mode);
      if (!result) options.note("Previous model call has no saved result; running it again.", "work");
    }
    if (!result) {
      const dir = mkdtempSync(join(options.dir, `${id}-`));
      const file = join(dir, "result.json");
      writeJson(started, dir);
      result = await run(dir, file);
    }
  } catch (error) {
    if (error instanceof TirionError && error.kind === "refused") writeJson(refused, true);
    throw error;
  }
  writeJson(done, result);
  options.usage(id, result.usage ?? {});
  return result;
}

async function ask(options: AgentOptions, id: string, instructions: string, data: unknown, schema: Record<string, unknown>): Promise<string> {
  const model = createTirionModel({ schema, timeoutMs: options.askMs, run: (prompt, input) => journaledResult(
    options, id, "ask", (_dir, resultFile) => runTirion(prompt, { ...input, resultFile, signal: options.signal }),
  ) });
  const result = await retryAgent(options, () => runAgent({ name: id === "read" ? "Reader" : "Skeptic", instructions, model: model.id, tools: [] },
    untrusted(data), { providers: [model] }));
  if (typeof result.content !== "string") throw new Error("Expected a text agent response.");
  return result.content;
}

export async function readReport(options: AgentOptions, report: unknown): Promise<Reading> {
  const props = { decision: choices(reads), reason: string, expected: string, actual: string, snippet: string };
  const raw = fields(await ask(options, "read", reader, report, objectSchema(props)), Object.keys(props));
  return { decision: oneOf(raw.decision!, reads), reason: raw.reason!, expected: raw.expected!, actual: raw.actual!, snippet: raw.snippet! };
}

export async function challengeRepro(options: AgentOptions, attempt: number, evidence: unknown): Promise<Challenge> {
  const props = { verdict: choices(verdicts), reason: string };
  const raw = fields(await ask(options, `challenge-${attempt}`, skeptic, evidence, objectSchema(props)), Object.keys(props));
  return { verdict: oneOf(raw.verdict!, verdicts), reason: raw.reason! };
}

export async function runWorker(
  options: AgentOptions, id: string, task: string, prepare: (dir: string) => Promise<string>,
): Promise<{ result: TirionResult; checkout: string }> {
  const checkoutFile = join(options.dir, `${id}-checkout.json`);
  const result = await retryAgent(options, () => journaledResult(options, id, "build", async (dir, resultFile) => {
    const checkout = await prepare(dir);
    writeJson(checkoutFile, checkout);
    const goCache = join(dir, "build");
    mkdirSync(goCache);
    const input: TirionOptions = { cwd: checkout, mode: "build", timeoutMs: options.workMs, resultFile, goCache };
    const supervisor = new SubagentSupervisor({ store: new FileSubagentSessionStore(join(dir, "sessions.json")) });
    try {
      const session = await supervisor.start({ task, stdin: task, signal: options.signal,
        sandbox: new LocalSandbox({ mode: "local", root: checkout, inheritEnv: false }),
        profile: { id, name: id.startsWith("fix") ? "Fixer" : "Reproducer", runtime: "code-agent", command: program("tirion"),
          args: tirionArgs(input), env: tirionEnv(goCache), cwd: checkout, timeoutMs: options.workMs },
      });
      const finished = (await supervisor.wait(session.id)).result;
      options.signal?.throwIfAborted();
      if (!finished) throw new TirionError("failure", "The worker did not return a result.");
      if (finished.timedOut) throw new TirionError("timed_out", "The worker timed out.");
      return readTirionResult(finished.stdout, finished.stderr, finished.exitCode, null, finished.durationMs, "build");
    } finally { supervisor.dispose(); }
  }));
  const checkout = readJson<string>(checkoutFile);
  if (!checkout) throw new Error("Missing worker checkout.");
  return { result, checkout };
}
