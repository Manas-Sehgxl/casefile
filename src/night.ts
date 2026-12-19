import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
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
import { preflightNight } from "./night-preflight.ts";
import { configurePrograms } from "./programs.ts";
import { prepareModules } from "./prepare-modules.ts";
import type { Report } from "./prompts/crew.ts";
import { createPublisher } from "./publisher.ts";
import type { Publisher } from "./publisher.ts";
import { finishNightReport } from "./report.ts";
import { RunLog } from "./run-log.ts";
import type { CaseEventDetails } from "./run-log.ts";
import { TirionError } from "./tirion.ts";

const caseId = /^[a-z][a-z0-9-]{0,31}-[1-9]\d{0,15}$/;
const minute = 60_000;
interface Job { id: string; target: Target; report: Report }
interface NightState {
  version: 1; id: string; started: number; idTime?: number; config: string; finished?: boolean;
  active?: Job; retrying?: boolean; retries?: Job[];
}
export interface NightOptions {
  fetch?: typeof fetch;
  publisher?: (target: Target) => Publisher;
  signal?: AbortSignal;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>;
}

function goOptions(config: NightConfig, signal?: AbortSignal): CrewGo {
  const cacheDir = join(config.stateDir, "go-cache");
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  return { cacheDir, timeoutMs: config.timeouts.goMs, concurrency: config.concurrency, signal };
}

function prepPath(config: NightConfig, target: Target): string {
  return join(config.stateDir, "prepared", `${target.name}-${target.headSha}.json`);
}

export async function prepareNight(config: NightConfig, signal?: AbortSignal): Promise<void> {
  const release = lockNight(config.stateDir);
  try {
    configurePrograms(config.executables, ["git", "podman"]);
    const go = goOptions(config, signal);
    for (const target of config.targets) {
      await prepareModules(target, go, console.log);
      await storeBaseline(target, prepPath(config, target), go);
      console.log(`${target.name}: offline baseline stored.`);
    }
  } finally { release(); }
}

function jobDir(config: NightConfig, id: string): string {
  if (!caseId.test(id)) throw new Error("Invalid case id.");
  return join(config.stateDir, "cases", id);
}

export function status(config: NightConfig): { id: string; step: CaseState["step"]; outcome?: CaseState["outcome"] }[] {
  try {
    return readdirSync(join(config.stateDir, "cases"), { withFileTypes: true }).filter((entry) => entry.isDirectory() && caseId.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name)).flatMap(({ name }) => {
        const state = readCase(jobDir(config, name));
        return state ? [{ id: name, step: state.step, outcome: state.outcome }] : [];
      });
  } catch (error) { if (!missing(error)) throw error; return []; }
}

function nextJob(config: NightConfig, log: RunLog): Job | undefined {
  const jobs = config.targets.flatMap((target) => reportsFor(target, () => log.event({ step: "night", activity: "work",
    message: `${target.name}: skipped an invalid report file.`,
  })).map((report) => ({ id: `${target.name}-${report.number}`, target, report })));
  jobs.sort((a, b) => Date.parse(a.report.createdAt) - Date.parse(b.report.createdAt) || a.report.number - b.report.number || a.id.localeCompare(b.id));
  return jobs.find(({ id }) => !readCase(jobDir(config, id))?.outcome);
}

async function openNight(path: string, config: NightConfig, now: () => number, options: NightOptions) {
  const saved = readJson<NightState>(path);
  const hash = createHash("sha256").update(JSON.stringify(config)).digest("hex");
  if (saved?.version === 1 && !saved.finished) {
    if (saved.config !== hash) throw new Error("Config differs from the unfinished night.");
    if (!/^\d{8}T\d{9}Z$/.test(saved.id)) throw new Error("Invalid saved night id.");
    return { state: saved, resumed: true };
  }
  if (saved && saved.version !== 1) throw new Error("Unsupported night state version.");
  await preflightNight(config, options.fetch, options.signal);
  const started = now();
  const idTime = Math.max(started, (saved?.idTime ?? saved?.started ?? -1) + 1);
  const id = new Date(idTime).toISOString().replace(/[-:.]/g, "");
  const state: NightState = { version: 1, id, started, idTime, config: hash };
  writeJson(path, state);
  return { state, resumed: false };
}

function describeFailure(error: unknown): string {
  if (!(error instanceof TirionError)) return "A required operation failed.";
  if (error.kind === "refused") return "The model provider refused the request.";
  if (error.kind === "timed_out") return "The model call timed out.";
  if (error.kind === "plan_limit_reached") return "The model plan limit was reached.";
  return "The model call did not complete successfully.";
}

async function processJob(config: NightConfig, night: NightState, job: Job, log: RunLog, options: NightOptions): Promise<CaseState> {
  const dir = jobDir(config, job.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { signal } = options;
  const go = goOptions(config, signal);
  const logStep = (step: CaseState["step"], message: string, details?: CaseEventDetails) =>
    log.event({ ...details, caseId: job.id, step, message, activity: details?.activity ?? "work" });
  const step = () => readCase(dir)?.step ?? "read";
  const prior = readCase(dir);
  if (night.retrying && prior?.outcome === "error" && prior.errorKind === "infrastructure" && !prior.retried) {
    logStep(prior.step, "Retrying once after the rest of the backlog (infrastructure error).");
    writeJson(join(dir, "case.json"), { ...prior, outcome: undefined, reason: undefined, errorKind: undefined, retried: true });
  }
  const agents = { dir, signal, askMs: config.timeouts.askMs, workMs: config.timeouts.workMs, wait: (ms: number) => sleep(options, ms),
    usage: (id: string, usage: Parameters<RunLog["tokens"]>[3]) => log.tokens(job.id, step(), id, usage),
    note: (message: string, activity: "work" | "waiting") => log.event({ caseId: job.id, step: step(), message, activity }),
  };
  const baseline = async () => {
    const path = join(config.stateDir, "baselines", night.id, `${job.target.name}.json`);
    const existing = readJson<Baseline>(path);
    if (existing?.vet) return existing;
    const prepared = readJson<Baseline>(prepPath(config, job.target));
    if (!prepared?.vet) return storeBaseline(job.target, path, go);
    mkdirSync(join(config.stateDir, "baselines", night.id), { recursive: true, mode: 0o700 });
    writeJson(path, prepared);
    return prepared;
  };
  let saved: CaseState;
  try {
    const nightId = createHash("sha256").update(night.id).digest("hex").slice(0, 12);
    saved = await runCase({ ...job, nightId, dir, config, go, agents, baseline, signal, fetch: options.fetch, event: logStep,
      publisher: config.publish ? options.publisher?.(job.target) ?? createPublisher({ allowedRepos: [job.target.githubRepo] }) : undefined,
    });
  } catch (error) {
    signal?.throwIfAborted();
    const recovered = readCase(dir);
    const step = recovered?.step ?? "read";
    saved = { ...(recovered ?? { report: job.report, target: job.target, step: "read", reproAttempt: 0, fixAttempt: 0,
      attempts: [], feedback: "", disputed: false }), outcome: "error",
      reason: `Case stopped in ${step}: ${describeFailure(error)}`,
      errorKind: error instanceof TirionError && error.kind === "refused" ? "refused" : "infrastructure",
    };
    writeJson(join(dir, "case.json"), saved);
    logStep(saved.step, saved.reason!);
  }
  logStep(saved.step, `Outcome: ${saved.outcome}. Tokens: ${log.total(job.id)}.${saved.history?.kind === "culprit" ? ` Culprit: ${saved.history.sha}.` : ""}`);
  console.log(`${job.id}: ${saved.outcome}. Tokens: ${log.total(job.id)}.`);
  return saved;
}

function sleep(options: NightOptions, ms: number): Promise<unknown> {
  return options.sleep ? options.sleep(ms, options.signal) : delay(ms, undefined, { signal: options.signal });
}

function selectJob(config: NightConfig, state: NightState, log: RunLog): Job | undefined {
  if (state.active) return state.active;
  const fresh = nextJob(config, log);
  if (fresh) return fresh;
  const retry = state.retries?.shift();
  state.retrying = retry ? true : undefined;
  return retry;
}

async function backlog(config: NightConfig, state: NightState, path: string, log: RunLog, options: NightOptions): Promise<void> {
  const now = options.now ?? Date.now;
  let heartbeat = now();
  while (!options.signal?.aborted) {
    const job = selectJob(config, state, log);
    if (job) {
      state.active = job;
      writeJson(path, state);
      const result = await processJob(config, state, job, log, options);
      if (!state.retrying && result.outcome === "error" && result.errorKind === "infrastructure") {
        (state.retries ??= []).push(job);
      }
      state.active = undefined;
      state.retrying = undefined;
      writeJson(path, state);
      heartbeat = now();
      continue;
    }
    const left = state.started + config.minHours * 3_600_000 - now();
    if (left <= 0) break;
    if (heartbeat <= now()) {
      log.event({ step: "night", activity: "waiting", message: "Backlog empty. Waiting for new reports." });
      heartbeat = now() + 15 * minute;
    }
    await sleep(options, Math.min(left, 3 * minute, Math.max(1, heartbeat - now())));
  }
}

export async function runNight(config: NightConfig, options: NightOptions = {}): Promise<void> {
  const release = lockNight(config.stateDir);
  const omegaHome = process.env.OMEGA_HOME;
  try {
    process.env.OMEGA_HOME = join(config.stateDir, "omega");
    configurePrograms(config.executables, ["git", "tar", "podman", "tirion", "gh"]);
    const now = options.now ?? Date.now;
    const path = join(config.stateDir, "night.json");
    const { state, resumed } = await openNight(path, config, now, options);
    const nightDir = join(config.runsDir, state.id);
    const log = new RunLog(nightDir, now);
    if (resumed && log.last && log.last.kind !== "complete") log.event({ kind: "restart", step: "night", activity: "work",
      message: `Process stopped at or after ${log.last.at} (last recorded event).` });
    if (resumed && state.active) {
      const step = readCase(jobDir(config, state.active.id))?.step ?? "read";
      log.event({ caseId: state.active.id, step, activity: "work", message: `Picked up ${state.active.id} again at ${step}.` });
    }
    if (!log.reporting && log.last?.kind !== "complete") {
      log.event({ kind: "start", step: "night", activity: "work", message: config.publish ? "Publishing enabled." : "Dry run: publishing and gate disabled." });
      try { await backlog(config, state, path, log, options); }
      catch (error) { if (!options.signal?.aborted) throw error; }
      if (options.signal?.aborted) { log.event({ kind: "stop", step: "night", activity: "work", message: "Stopped; checkpoint kept." }); return; }
    }
    await finishNightReport({ nightDir, stateDir: config.stateDir }, log, config.timeouts.askMs, options.signal);
    if (!options.signal?.aborted) writeJson(path, { ...state, finished: true });
  } finally {
    if (omegaHome === undefined) delete process.env.OMEGA_HOME;
    else process.env.OMEGA_HOME = omegaHome;
    release();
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
    else if (!positionals.length) await runNight(config, { signal: controller.signal });
    else throw new Error("Unknown night command.");
  } finally { process.off("SIGTERM", stop); process.off("SIGINT", stop); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Night failed."); process.exitCode = 1; }
}
