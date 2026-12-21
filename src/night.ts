import { mkdirSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { readCase } from "./case-state.ts";
import type { CaseState } from "./case-state.ts";
import { runCase } from "./case-workflow.ts";
import { storeBaseline } from "./crew-go.ts";
import type { Baseline, CrewGo } from "./crew-go.ts";
import { missing, readJson, writeJson } from "./durable.ts";
import { loadNightConfig, reportsFor } from "./night-config.ts";
import type { NightConfig, Target } from "./night-config.ts";
import { lockNight } from "./night-lock.ts";
import { caseDirectory, caseIdPattern, pathWithin } from "./night-paths.ts";
import { nightClock, waitUntil } from "./night-clock.ts";
import type { NightClockOptions } from "./night-clock.ts";
import { batteryWarning, holdSleepInhibitor } from "./night-power.ts";
import { openNight } from "./night-state.ts";
import type { Job, NightState } from "./night-state.ts";
import { goOptions, prepPath, prepareNight } from "./night-prepare.ts";
import { configurePrograms } from "./programs.ts";
import { duration } from "./report-time.ts";
import { createPublisher } from "./publisher.ts";
import type { Publisher } from "./publisher.ts";
import { finishNightReport } from "./report.ts";
import { RunLog } from "./run-log.ts";
import type { CaseEventDetails, RunEvent } from "./run-log.ts";
import { TirionError } from "./tirion.ts";
import { refusalMessage } from "./model-choice.ts";
import { verifyModel } from "./night-models.ts";

export { prepareNight };
const minute = 60_000;
export interface NightOptions extends NightClockOptions {
  fetch?: typeof fetch;
  onEvent?: (event: RunEvent) => void;
  pace?: () => Promise<void>;
  goRunner?: CrewGo["runner"];
  publisher?: (target: Target) => Publisher;
  signal?: AbortSignal;
}

export function status(config: NightConfig): { id: string; step: CaseState["step"]; outcome?: CaseState["outcome"] }[] {
  try {
    return readdirSync(pathWithin(config.stateDir, "cases"), { withFileTypes: true }).filter((entry) => entry.isDirectory() && caseIdPattern.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name)).flatMap(({ name }) => {
        const state = readCase(caseDirectory(config.stateDir, name));
        return state ? [{ id: name, step: state.step, outcome: state.outcome }] : [];
      });
  } catch (error) { if (!missing(error)) throw error; return []; }
}

function nextJob(config: NightConfig, log: RunLog): Job | undefined {
  const jobs = config.targets.flatMap((target) => reportsFor(target, () => log.event({ step: "night", activity: "work",
    message: `${target.name}: skipped an invalid report file.`,
  })).map((report) => ({ id: `${target.name}-${report.number}`, target, report })));
  jobs.sort((a, b) => Date.parse(a.report.createdAt) - Date.parse(b.report.createdAt) || a.report.number - b.report.number || a.id.localeCompare(b.id));
  const job = jobs.find(({ id }) => !readCase(caseDirectory(config.stateDir, id))?.outcome);
  if (job) return { ...job, model: config.caseModels?.[job.id] ?? config.model };
}

function describeFailure(error: unknown, model: Job["model"]): string {
  if (!(error instanceof TirionError)) return "A required operation failed.";
  if (error.kind === "refused") return refusalMessage(model);
  if (error.kind === "timed_out") return "The model call timed out.";
  if (error.kind === "plan_limit_reached") return "The model plan limit was reached.";
  return "The model call did not complete successfully.";
}

async function processJob(config: NightConfig, night: NightState, job: Job, log: RunLog, options: NightOptions): Promise<CaseState> {
  const dir = caseDirectory(config.stateDir, job.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { signal } = options;
  const go = { ...goOptions(config, signal), runner: options.goRunner };
  const logStep = (step: CaseState["step"], message: string, details?: CaseEventDetails) =>
    log.event({ ...details, caseId: job.id, step, message, activity: details?.activity ?? "work" });
  const step = () => readCase(dir)?.step ?? "read";
  const prior = readCase(dir);
  if (night.retrying && prior?.outcome === "error" && prior.errorKind === "infrastructure" && !prior.retried) {
    logStep(prior.step, "Retrying once after the rest of the backlog (infrastructure error).");
    writeJson(pathWithin(dir, "case.json"), { ...prior, outcome: undefined, reason: undefined, errorKind: undefined, retried: true });
  }
  const model = prior ? prior.model : job.model;
  const agents = { dir, model, signal, askMs: config.timeouts.askMs, workMs: config.timeouts.workMs, wait: (ms: number) => sleep(options, ms),
    usage: (id: string, usage: Parameters<RunLog["tokens"]>[3]) => log.tokens(job.id, step(), id, usage),
    note: (message: string, activity: "work" | "waiting") => log.event({ caseId: job.id, step: step(), message, activity }),
  };
  const baseline = async () => {
    const path = pathWithin(config.stateDir, "baselines", night.id, `${job.target.name}.json`);
    const existing = readJson<Baseline>(path);
    if (existing?.vet) return existing;
    const prepared = readJson<Baseline>(prepPath(config, job.target));
    if (!prepared?.vet) return storeBaseline(job.target, path, go);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeJson(path, prepared);
    return prepared;
  };
  let saved: CaseState;
  try {
    const nightId = createHash("sha256").update(night.id).digest("hex").slice(0, 12);
    saved = await runCase({ ...job, nightId, dir, config, go, agents, baseline, signal, fetch: options.fetch, event: logStep, pace: options.pace,
      publisher: config.publish ? options.publisher?.(job.target) ?? createPublisher({ allowedRepos: [job.target.githubRepo] }) : undefined,
    });
  } catch (error) {
    signal?.throwIfAborted();
    const recovered = readCase(dir);
    const step = recovered?.step ?? "read";
    saved = { ...(recovered ?? { report: job.report, target: job.target, step: "read", reproAttempt: 0, fixAttempt: 0,
      attempts: [], feedback: "", disputed: false, model }), outcome: "error",
      reason: `Case stopped in ${step}: ${describeFailure(error, model)}`,
      errorKind: error instanceof TirionError && error.kind === "refused" ? "refused" : "infrastructure",
    };
    writeJson(pathWithin(dir, "case.json"), saved);
    if (saved.errorKind !== "refused") logStep(saved.step, saved.reason!);
  }
  if (saved.errorKind === "refused") logStep(saved.step, saved.reason ?? refusalMessage(model));
  logStep(saved.step, `Outcome: ${saved.outcome}. Tokens: ${log.total(job.id)}.${saved.history?.kind === "culprit" ? ` Culprit: ${saved.history.sha}.` : ""}`);
  console.log(`${job.id}: ${saved.outcome}. Tokens: ${log.total(job.id)}.`);
  return saved;
}

function sleep(options: NightOptions, ms: number): Promise<void> {
  return waitUntil((options.now ?? Date.now)() + ms, options.signal, options);
}

function selectJob(config: NightConfig, state: NightState, log: RunLog): Job | undefined {
  if (state.active) return state.active;
  const fresh = nextJob(config, log);
  if (fresh) return fresh;
  const retry = state.retries?.shift();
  state.retrying = retry ? true : undefined;
  return retry;
}

async function backlog(config: NightConfig, state: NightState, path: string, log: RunLog, options: NightOptions,
  account: () => number, checked: Set<string>): Promise<void> {
  let heartbeat = account();
  while (!options.signal?.aborted) {
    const job = selectJob(config, state, log);
    if (job) {
      if (!state.active && !state.retrying) await verifyModel(job.model, checked, options.signal);
      state.active = job;
      writeJson(path, state);
      const result = await processJob(config, state, job, log, options);
      if (!state.retrying && result.outcome === "error" && result.errorKind === "infrastructure") {
        (state.retries ??= []).push(job);
      }
      state.active = undefined;
      state.retrying = undefined;
      heartbeat = account();
      writeJson(path, state);
      continue;
    }
    const running = account();
    const left = config.minHours * 3_600_000 - running;
    if (left <= 0) break;
    if (heartbeat <= running) {
      log.event({ step: "night", activity: "waiting", message: "Backlog empty. Waiting for new reports." });
      heartbeat = running + 15 * minute;
    }
    await sleep(options, Math.min(left, 3 * minute, heartbeat - running));
  }
}

export async function runNight(config: NightConfig, options: NightOptions = {}): Promise<void> {
  const release = lockNight(config.stateDir);
  const omegaHome = process.env.OMEGA_HOME;
  try {
    process.env.OMEGA_HOME = pathWithin(config.stateDir, "omega");
    configurePrograms(config.executables, ["git", "tar", "podman", "tirion", "gh"]);
    const now = options.now ?? Date.now;
    const path = pathWithin(config.stateDir, "night.json");
    await runOpenedNight(config, options, path, await openNight(path, config, now, options));
  } finally {
    if (omegaHome === undefined) delete process.env.OMEGA_HOME;
    else process.env.OMEGA_HOME = omegaHome;
    release();
  }
}

async function runOpenedNight(config: NightConfig, options: NightOptions, path: string,
  { state, resumed, warnings, checked }: Awaited<ReturnType<typeof openNight>>): Promise<void> {
  const now = options.now ?? Date.now;
  const nightDir = pathWithin(config.runsDir, state.id);
  const priorMs = state.runningMs ?? 0;
  const sample = nightClock(options);
  const log = new RunLog(nightDir, () => { account(); return now(); }, options.onEvent);
  function account(): number {
    if (log.last?.kind === "complete") return priorMs;
    const { runningMs, sleepMs } = sample();
    state.runningMs = priorMs + runningMs;
    if (sleepMs) log.event({ kind: "sleep", sleepMs, step: "night", activity: "waiting",
      message: `The computer slept for ${duration(sleepMs)}.` }, now());
    return state.runningMs;
  }
  let savedMs = priorMs;
  const timer = setInterval(() => {
    const running = account();
    if (running - savedMs < 5000) return;
    writeJson(path, state);
    savedMs = running;
  }, 1000).unref();
  try {
    if (resumed && log.last && log.last.kind !== "complete") log.event({ kind: "restart", step: "night", activity: "work",
      message: `Process stopped at or after ${log.last.at} (last recorded event).` });
    if (resumed && state.active) {
      const step = readCase(caseDirectory(config.stateDir, state.active.id))?.step ?? "read";
      log.event({ kind: "resume", caseId: state.active.id, step, activity: "work", message: `Picked up ${state.active.id} again at ${step}.` });
    }
    if (!log.reporting && log.last?.kind !== "complete") {
      log.event({ kind: "start", step: "night", activity: "work", message: config.publish ? "Publishing enabled." : "Dry run: publishing and gate disabled." });
      for (const message of warnings) log.event({ step: "night", activity: "work", message });
      try { await backlog(config, state, path, log, options, account, checked); }
      catch (error) { if (!options.signal?.aborted) throw error; }
      if (options.signal?.aborted) { log.event({ kind: "stop", step: "night", activity: "work", message: "Stopped; checkpoint kept." }); return; }
    }
    await finishNightReport({ nightDir, stateDir: config.stateDir }, log, config.timeouts.askMs, options.signal);
    if (!options.signal?.aborted) state.finished = true;
  } finally {
    clearInterval(timer);
    writeJson(path, state);
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { config: { type: "string", default: "casefile.config.json" } } });
  const config = loadNightConfig(values.config);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    if (positionals[0] === "status") for (const row of status(config)) console.log(`${row.id}  ${row.step}${row.outcome ? `  ${row.outcome}` : ""}`);
    else if (positionals[0] === "prepare") await prepareNight(config, controller.signal);
    else if (!positionals.length) {
      const target = config.targets.map(({ name }) => name).join(", ");
      const warning = batteryWarning(undefined, target);
      if (warning) console.warn(warning);
      const release = await holdSleepInhibitor(undefined, undefined, target);
      try { await runNight(config, { signal: controller.signal }); }
      finally { release(); }
    }
    else throw new Error("Unknown night command.");
  } finally { process.off("SIGTERM", stop); process.off("SIGINT", stop); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Night failed."); process.exitCode = 1; }
}
