import { execFile } from "node:child_process";
import { join } from "node:path";
import { FileSubagentSessionStore, LocalSandbox, SubagentSupervisor } from "@future-agi/omega-core";
import { readModelChoice } from "./model-choice.ts";
import type { ModelChoice } from "./model-choice.ts";
import { program } from "./programs.ts";
import { asRecord } from "./publish-values.ts";
import { readTirionResult, runTirion, tirionArgs, tirionEnv, TirionError } from "./tirion.ts";
import type { TirionOptions, TirionResult } from "./tirion.ts";

function selectedEnv(choice: ModelChoice, goCache?: string): Record<string, string> {
  const { provider, model } = readModelChoice(choice);
  return { ...tirionEnv(goCache), TIRION_BUILD_PROVIDER_PROFILE: provider,
    TIRION_BUILD_BASE_MODEL: model, TIRION_ROUTING_ENABLED: "0" };
}

function launchArgs(input: TirionOptions, choice?: ModelChoice): string[] {
  const args = tirionArgs(input);
  if (choice) {
    args.push("--no-subagents");
    // Ask can select its own saved provider instead of Build's. Keep Ask's tool denial but use the pinned Build route.
    if (input.mode === "ask") {
      args[1] = "build";
      args.push("--prompt-permission-mode", "fail-on-ask");
    }
  }
  return args;
}

export async function runCaseModel(prompt: string, input: TirionOptions, dir: string, id: string, choice?: ModelChoice): Promise<TirionResult> {
  if (input.mode === "ask" && !choice) return runTirion(prompt, input);
  const supervisor = new SubagentSupervisor({ store: new FileSubagentSessionStore(join(dir, "sessions.json")) });
  try {
    const session = await supervisor.start({ task: prompt, stdin: prompt, signal: input.signal,
      sandbox: new LocalSandbox({ mode: "local", root: input.cwd, inheritEnv: false }),
      profile: { id, name: id.startsWith("fix") ? "Fixer" : id.startsWith("reproduce") ? "Reproducer" : id,
        runtime: "code-agent", command: program("tirion"), args: launchArgs(input, choice),
        env: choice ? selectedEnv(choice, input.goCache) : tirionEnv(input.goCache), cwd: input.cwd, timeoutMs: input.timeoutMs },
    });
    const result = (await supervisor.wait(session.id)).result;
    input.signal?.throwIfAborted();
    if (!result) throw new TirionError("failure", "The worker did not return a result.");
    if (result.timedOut) throw new TirionError("timed_out", "The worker timed out.");
    return readTirionResult(result.stdout, result.stderr, result.exitCode, null, result.durationMs, input.mode);
  } finally { supervisor.dispose(); }
}

function doctor(choice: ModelChoice, signal?: AbortSignal): Promise<unknown> {
  const args = ["doctor", "--probe", "--only", `probe:${choice.provider}`, "--no-update-check", "--no-repo-profile", "--json"];
  return new Promise((resolve, reject) => {
    execFile(program("tirion"), args, { env: selectedEnv(choice), signal, shell: false, timeout: 20_000,
      killSignal: "SIGKILL", maxBuffer: 256 * 1024 }, (error, stdout) => {
      if (error) { reject(new Error("Tirion doctor did not complete successfully.")); return; }
      try { resolve(JSON.parse(stdout) as unknown); }
      catch (error) { reject(error); }
    });
  });
}

export async function checkModelSignIn(choice: ModelChoice, signal?: AbortSignal): Promise<void> {
  const model = readModelChoice(choice);
  try {
    const data = asRecord(asRecord(await doctor(model, signal))?.data);
    if (Array.isArray(data?.checks) && data.checks.some((row: unknown) => {
      const check = asRecord(row);
      return check?.name === `probe:${model.provider}` && check.status === "ok";
    })) return;
  } catch { signal?.throwIfAborted(); }
  throw new Error(`Could not verify Tirion sign-in for ${model.provider}. Run tirion auth set ${model.provider} and check the selected model.`);
}
