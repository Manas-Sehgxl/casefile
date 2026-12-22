import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { isAbsolute, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { missing, readJson, readText } from "./durable.ts";
import { checkPath } from "./history-git.ts";
import { loadNightDirectories } from "./night-config.ts";
import { lockStateDirectory } from "./night-lock.ts";
import { pathWithin } from "./night-paths.ts";
import { holdSleepInhibitor } from "./night-power.ts";
import { writeNightReport } from "./report.ts";
import type { Score } from "./score-data.ts";
import { plannedKillEnding, SupervisorLog } from "./supervisor-log.ts";

const night = fileURLToPath(new URL("./night.ts", import.meta.url));
const maxDelay = 2_147_483_647;
const minute = 60_000;
const maxRestarts = 5;
const restartDelays = [5_000, 30_000, 120_000] as const;
type StopSignal = "SIGINT" | "SIGTERM";

export interface SupervisorOptions {
  crashAfterMs?: number;
  nightScript?: string;
  restartDelaysMs?: readonly [number, number, number];
  resetAfterMs?: number;
}

function validDelay(ms: number, minimum = 1): boolean {
  return Number.isInteger(ms) && ms >= minimum && ms <= maxDelay;
}

export function parseCrashDuration(value: string): number {
  const match = /^(\d+)([hm])$/.exec(value);
  const ms = Number(match?.[1]) * (match?.[2] === "h" ? 60 : 1) * minute;
  if (match?.[0] !== value || !validDelay(ms)) throw new Error("Expected a positive crash-test duration such as 3h or 90m (under 25 days).");
  return ms;
}

function signalGroup(child: ChildProcess | undefined, signal: NodeJS.Signals): boolean {
  if (!child?.pid) return false;
  try { return process.kill(-child.pid, signal); }
  catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    return false;
  }
}

interface Exit { code: number | null; signal: NodeJS.Signals | null; planned: boolean; elapsed: number }

function waitForChild(child: ChildProcess): Promise<Omit<Exit, "planned" | "elapsed">> {
  return new Promise((ok, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => ok({ code, signal }));
  });
}

function resultText({ code, signal, planned }: Exit): string {
  if (signal) return `The night was stopped with ${signal}${planned && signal === "SIGKILL" ? " (planned crash test)" : ""}.`;
  return `The night exited with code ${code}.`;
}

async function restartNight(start: (attempt: number) => Promise<Exit>, log: SupervisorLog, stop: AbortSignal,
  backoff: readonly [number, number, number], resetAfter: number): Promise<number> {
  let restarts = 0;
  let starts = 0;
  while (!stop.aborted) {
    const exit = await start(starts++);
    log.record(resultText(exit));
    if (stop.aborted || exit.code === 0) return 0;
    if (exit.elapsed > resetAfter) restarts = 0;
    if (restarts === maxRestarts) {
      log.record(`Restart limit reached after ${maxRestarts} consecutive restarts.`);
      return exit.code ?? 1;
    }
    const pause = backoff[Math.min(restarts++, 2)]!;
    try { await delay(pause, undefined, { signal: stop }); }
    catch (error) { if (!stop.aborted) throw error; }
  }
  return 0;
}

function refreshReport(nightDir: string | undefined, stateDir: string): void {
  if (!nightDir) return;
  try { readText(pathWithin(nightDir, "report.html")); }
  catch (error) { if (missing(error)) return; throw error; }
  writeNightReport({ nightDir, stateDir }, readJson<Score>(pathWithin(nightDir, "score.json")));
}

class SupervisedNight {
  private readonly log: SupervisorLog;
  private readonly launch: () => ChildProcess;
  private readonly stateDir: string;
  private readonly crashAfter?: number;
  private child?: ChildProcess;
  private deadline?: number;
  private ending?: string;
  private planned = false;
  private usedCrash = false;

  constructor(log: SupervisorLog, launch: () => ChildProcess, stateDir: string, crashAfter?: number) {
    this.log = log;
    this.launch = launch;
    this.stateDir = stateDir;
    this.crashAfter = crashAfter;
  }

  private sampleBeforeCrash(child: ChildProcess): NodeJS.Timeout | undefined {
    if (this.deadline === undefined || this.usedCrash) return;
    // Give the read a head start; the signal must not wait for it.
    return setTimeout(async () => {
      const ending = await plannedKillEnding(this.stateDir);
      if (this.child === child && !this.usedCrash) this.ending = ending;
    }, Math.max(0, this.deadline - Date.now() - 100));
  }

  async start(attempt: number): Promise<Exit> {
    const started = performance.now();
    this.planned = false;
    this.ending = undefined;
    this.child = this.launch();
    const exit = waitForChild(this.child);
    if (attempt === 0 && this.crashAfter !== undefined) this.deadline = Date.now() + this.crashAfter;
    const sample = this.sampleBeforeCrash(this.child);
    try {
      this.log.record(attempt === 0 ? "Started the night." : `Started again (restart ${attempt}).`);
      if (attempt === 0 && this.deadline !== undefined) {
        this.log.record(`Planned crash test: will send SIGKILL to the night process group at ${new Date(this.deadline).toISOString()}.`);
      }
      this.check();
      const result = await exit;
      if (result.code !== 0 && !(this.planned && result.signal === "SIGKILL")) this.stop("SIGKILL");
      return { ...result, planned: this.planned, elapsed: performance.now() - started };
    } finally {
      clearTimeout(sample);
      if (this.child.exitCode === null && this.child.signalCode === null) {
        this.stop("SIGKILL");
        await exit.catch(() => {});
      }
      this.child = undefined;
    }
  }

  check(): void {
    if (!this.child?.pid || this.usedCrash || this.deadline === undefined || Date.now() < this.deadline) {
      this.log.flush();
      return;
    }
    this.planned = signalGroup(this.child, "SIGKILL");
    this.usedCrash = this.planned;
    this.log.record(`Sending SIGKILL to the night process group (planned crash test)${this.ending ?? "."}`);
  }

  stop(signal: NodeJS.Signals): void { signalGroup(this.child, signal); }
}

export async function runSupervisor(configName: string, options: SupervisorOptions = {}): Promise<number> {
  const { stateDir, runsDir, targetLabel } = loadNightDirectories(configName);
  const script = options.nightScript ?? night;
  checkPath(script);
  if (!isAbsolute(script)) throw new Error("Expected an absolute night script path.");
  const backoff = options.restartDelaysMs ?? restartDelays;
  const resetAfter = options.resetAfterMs ?? 30 * minute;
  const crashAfter = options.crashAfterMs;
  if (!backoff.every((ms) => validDelay(ms, 0)) || !validDelay(resetAfter, 0) ||
    (crashAfter !== undefined && !validDelay(crashAfter))) throw new Error("Invalid supervisor delay.");
  const lock = lockStateDirectory(stateDir, "supervisor");
  try {
    const log = new SupervisorLog(stateDir, runsDir);
    // The night inherits the guard so a killed supervisor cannot leave an unlocked, still-running night.
    const launch = () => spawn(process.execPath, [script, "--config", configName], {
      detached: true, stdio: ["ignore", "inherit", "inherit", lock.fd],
    });
    const child = new SupervisedNight(log, launch, stateDir, crashAfter);
    return await supervise(child, log, stateDir, backoff, resetAfter, crashAfter, targetLabel);
  } finally { lock.release(); }
}

async function supervise(child: SupervisedNight, log: SupervisorLog, stateDir: string,
  backoff: readonly [number, number, number], resetAfter: number, crashAfter?: number, targetLabel?: string): Promise<number> {
  const controller = new AbortController();
  let signal: StopSignal | undefined;
  let failure: unknown;
  const stop = (name: StopSignal) => {
    signal ??= name;
    controller.abort();
    child.stop(name);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const release = await holdSleepInhibitor(undefined, undefined, targetLabel);
    const timer = setInterval(() => {
      if (controller.signal.aborted) return;
      try { child.check(); }
      catch (error) { failure = error; controller.abort(); child.stop("SIGKILL"); }
    }, Math.min(250, crashAfter ?? 250));
    try {
      const code = await restartNight((attempt) => child.start(attempt), log, controller.signal, backoff, resetAfter);
      if (failure) throw failure;
      if (signal) return signal === "SIGINT" ? 130 : 143;
      if (code === 0) {
        try { refreshReport(log.flush(), stateDir); }
        catch { console.error("Could not refresh supervisor lines in the morning report. Rebuild it with npm run report."); }
      }
      return code;
    } finally { clearInterval(timer); release(); }
  } finally { process.off("SIGINT", stop); process.off("SIGTERM", stop); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { config: { type: "string" }, "crash-test-after": { type: "string" } } });
    if (!values.config) throw new Error("Usage: npm run supervise -- --config FILE [--crash-test-after 3h]");
    const crashAfterMs = values["crash-test-after"] === undefined ? undefined : parseCrashDuration(values["crash-test-after"]);
    process.exitCode = await runSupervisor(values.config, { crashAfterMs });
  } catch (error) { console.error(error instanceof Error ? error.message : "Supervisor failed."); process.exitCode = 1; }
}
