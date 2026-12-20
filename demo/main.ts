import { existsSync, lstatSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { missing, readJson } from "../src/durable.ts";
import { checkPath } from "../src/history-git.ts";
import { runNight } from "../src/night.ts";
import { loadNightConfig } from "../src/night-config.ts";
import type { NightConfig } from "../src/night-config.ts";
import { lockNight } from "../src/night-lock.ts";
import { pathWithin } from "../src/night-paths.ts";
import { resolveProgram } from "../src/programs.ts";
import { oneLine } from "../src/publish-values.ts";
import type { RunEvent } from "../src/run-log.ts";
import { checkDemo } from "./check.ts";
import { setupDemo } from "./fixture.ts";
import { localRemote } from "./local-remote.ts";
import { recordedGo } from "./recorded-go.ts";

const stages = ["read", "reproduce", "challenge", "history", "fix", "verify", "gate", "finish", "report"] as const;
export interface DemoOptions { fast?: boolean; reset?: boolean; killAt?: string; recordedGo?: boolean; signal?: AbortSignal }

function observe(killAt?: string): (event: RunEvent) => void {
  let cachedSteps = 0;
  function stop(event: RunEvent): boolean {
    if (killAt === "report") return event.kind === "reporting";
    if (killAt !== event.step) return false;
    if (killAt === "history") return event.bisect?.phase === "bisect" && !event.bisect.cached && event.message.startsWith("bisect step 3,");
    if (killAt === "gate") return event.message.startsWith("Attempt 1:");
    return event.message === "Started.";
  }
  return (event) => {
    const bisect = event.bisect;
    if (bisect?.cached) {
      if (bisect.phase === "bisect") cachedSteps++;
      return;
    }
    if (cachedSteps && bisect?.phase === "bisect") {
      console.log(`Carrying on from bisect step ${cachedSteps + 1}. Steps 1 to ${cachedSteps} are not repeated.`);
      cachedSteps = 0;
    }
    if (!event.call && !event.message.startsWith("Outcome:") && event.kind !== "complete") {
      const prefix = event.caseId ? `${event.caseId} ${event.step}: ` : "night: ";
      console.log(prefix + oneLine(event.message, 80 - prefix.length));
    }
    if (stop(event)) {
      console.log(`Pulling the plug in ${killAt}.`);
      process.kill(process.pid, "SIGKILL");
    }
  };
}

function regularDirectory(path: string): void {
  try { if (!lstatSync(path).isDirectory()) throw new Error("Expected a real demo state directory."); }
  catch (error) { if (!missing(error)) throw error; }
}

function goExecutable(recorded: boolean | undefined): string | undefined {
  if (recorded) return undefined;
  try { return resolveProgram("go"); }
  catch (error) {
    if (!(error instanceof Error) || error.message !== "Could not resolve go to an executable file.") throw error;
    return undefined;
  }
}

function offline(root: string, go?: string): () => void {
  const original = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^GIT_|^CASEFILE_DEMO_|^SONAR_TOKEN$/.test(key)));
  for (const key of Object.keys(original)) delete process.env[key];
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_ALLOW_PROTOCOL: "file", CASEFILE_DEMO_WORK: root });
  if (go) process.env.CASEFILE_DEMO_GO = go;
  return () => {
    for (const key of Object.keys(process.env)) if (/^GIT_|^CASEFILE_DEMO_/.test(key)) delete process.env[key];
    Object.assign(process.env, original);
  };
}

function loadDemoConfig(root: string): NightConfig {
  const cwd = process.cwd();
  process.chdir(root);
  try { return loadNightConfig("config.json"); }
  finally { process.chdir(cwd); }
}

export async function runDemo(state: string, options: DemoOptions = {}): Promise<boolean> {
  if (options.killAt !== undefined && !stages.some((step) => step === options.killAt)) throw new Error(`Expected --kill-at ${stages.join("|")}.`);
  checkPath(state);
  state = resolve(state);
  regularDirectory(state);
  const release = lockNight(state);
  try {
    const root = pathWithin(state, "work");
    regularDirectory(root);
    const go = goExecutable(options.recordedGo);
    console.log("Casefile demo: the real night workflow, offline.");
    console.log("Recorded agent answers; local bare Git remote and pull requests.");
    console.log("Recorded gate: rejects the first Double fix, passes the second.");
    console.log(go ? "Go checks run locally on the demo library." : "Go checks use recorded results (no local Go run).");
    const restore = offline(root, go);
    try {
      const configPath = pathWithin(root, "config.json");
      if (options.reset || !existsSync(configPath)) {
        rmSync(root, { recursive: true, force: true });
        setupDemo(root);
      }
      const config = loadDemoConfig(root);
      for (const [actual, name] of [[config.stateDir, "night"], [config.runsDir, "runs"]] as const) {
        if (actual !== pathWithin(root, name)) throw new Error("Demo night and report paths must stay under demo state.");
        regularDirectory(actual);
      }
      regularDirectory(pathWithin(root, "remote.git"));
      const remote = localRemote(root, config.targets[0]?.moduleDir);
      if (!readJson<{ finished?: boolean }>(pathWithin(config.stateDir, "night.json"))?.finished) {
        await runNight(config, { publisher: () => remote.publisher, fetch: remote.fetch, signal: options.signal,
          goRunner: go ? undefined : recordedGo, pace: options.fast ? undefined : () => delay(2_500, undefined, { signal: options.signal }), onEvent: observe(options.killAt) });
      }
      if (options.signal?.aborted) return true;
      return await checkDemo(config, remote.saved());
    } finally { restore(); }
  } finally { release(); }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { fast: { type: "boolean" }, reset: { type: "boolean" }, "kill-at": { type: "string" } } });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGHUP", stop);
  try {
    const state = pathWithin(dirname(fileURLToPath(import.meta.url)), ".state");
    if (!await runDemo(state, { ...values, killAt: values["kill-at"], signal: controller.signal })) process.exitCode = 1;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    process.off("SIGHUP", stop);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) { console.error(oneLine(error instanceof Error ? error.message : "Demo failed.", 80)); process.exitCode = 1; }
}
