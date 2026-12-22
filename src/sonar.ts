import { waitUntil } from "./night-clock.ts";
import { readJson, writeJson } from "./durable.ts";
import { checkPrNumber, checkSha, oneLine } from "./publish-values.ts";
import { sonarApi, SonarRequestError } from "./sonar-api.ts";
import type { GateCondition, SonarIssue } from "./sonar-api.ts";
import { decimal } from "./sonar-locations.ts";
import type { GatePlaces } from "./sonar-locations.ts";

export type { GateCondition, SonarIssue } from "./sonar-api.ts";
export { formatFindings, summarizeGateFailure } from "./sonar-findings.ts";

const passedGate: unique symbol = Symbol("passedGate");
const passes = new WeakSet<GatePass>();

interface GateDetails {
  readonly headSha: string;
  readonly conditions: readonly GateCondition[];
  readonly issues: readonly SonarIssue[];
}

export interface GatePass extends GateDetails {
  readonly status: "passed";
  readonly pullRequest: number;
  readonly [passedGate]: true;
}

type GateFailure = GateDetails & { readonly status: "failed"; readonly locations?: readonly GatePlaces[] };

export type GateResult = GatePass | GateFailure | { readonly status: "unavailable"; readonly reason: string };

export interface GateCheck {
  readonly headSha: string;
  readonly status: "passed" | "failed";
}

export interface GateOptions {
  projectKey: string;
  pullRequest: number;
  headSha: string;
  timeoutMs: number;
  pollMs: number;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  onActivity?: (activity: "work" | "waiting") => void;
  onHeartbeat?: (activity: "work" | "waiting") => void;
  githubCheck?: (headSha: string, signal: AbortSignal) => Promise<GateCheck | undefined>;
}

export function isGatePass(result: GateResult, headSha: string): result is GatePass {
  return result.status === "passed" && passes.has(result) && result.headSha === headSha;
}

function verdict(status: GateCheck["status"], details: GateDetails, pullRequest: number): GateResult {
  if (status === "failed") return { status, ...details };
  const proof: GatePass = Object.freeze({ status, ...details, pullRequest, [passedGate]: true as const });
  passes.add(proof);
  return proof;
}

type Api = ReturnType<typeof sonarApi>;
type Analysis = NonNullable<Awaited<ReturnType<Api["analysis"]>>>;
interface ConfirmedFailure { failure: GateFailure; analysis: Analysis }
type Inspection = GateResult | ConfirmedFailure;

function sameAnalysis(before: Analysis, after?: Analysis): boolean {
  return !!after && after.sha === before.sha && after.date === before.date && after.gateStatus === before.gateStatus;
}

function locations(api: Api, conditions: readonly GateCondition[]): Promise<GatePlaces | undefined>[] {
  const metrics = new Map(conditions.filter(({ status }) => status === "ERROR").map((row) => [row.metricKey, row]));
  return [...metrics].flatMap(([key, condition]) => {
    if (!key) return [];
    if (/^(new_)?duplicated_(lines(_density)?|blocks|files)$/.test(key)) return [api.duplication(key).catch(() => undefined)];
    if (/^(new_)?security_(hotspots(_reviewed)?|review_rating)$/.test(key)) return [api.hotspots(key).catch(() => undefined)];
    if (/^(new_)?((line|branch)_)?coverage$/.test(key) && decimal(condition.actualValue) !== undefined) {
      return [api.coverage(key).catch(() => undefined)];
    }
    return [];
  });
}

async function readFindings(api: Api, { failure, analysis }: ConfirmedFailure): Promise<GateFailure> {
  const [issues, ...groups] = await Promise.all([api.issues().catch(() => []), ...locations(api, failure.conditions)] as const);
  const findings = groups.filter((group): group is GatePlaces => group !== undefined && group.total > 0);
  if (!(issues.length || findings.length) || !sameAnalysis(analysis, await api.analysis())) return failure;
  return { ...failure, issues, locations: findings };
}

async function enrich(options: GateOptions, confirmed: ConfirmedFailure, gateSignal: AbortSignal): Promise<GateFailure> {
  const budget = new AbortController();
  const timer = setTimeout(() => budget.abort(), 5_000);
  const signal = AbortSignal.any([gateSignal, budget.signal]);
  const { failure } = confirmed;
  const abort = Promise.withResolvers<GateFailure>();
  const onAbort = () => abort.resolve(failure);
  try {
    if (signal.aborted) return failure;
    signal.addEventListener("abort", onAbort, { once: true });
    const api = sonarApi(options.projectKey, options.pullRequest, options.fetch ?? fetch, signal);
    return await Promise.race([abort.promise, readFindings(api, confirmed).catch(() => failure)]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    budget.abort();
  }
}

async function inspect(api: Api, options: GateOptions, signal: AbortSignal): Promise<Inspection | string> {
  const { headSha, pullRequest } = options;
  const analysis = await api.analysis();
  if (!analysis) return "No SonarCloud analysis for this pull request yet.";
  if (analysis.sha === undefined) {
    const check = await options.githubCheck?.(headSha, signal);
    if (check?.headSha === headSha && (check.status === "passed" || check.status === "failed")) {
      // The check identifies its commit, but the details endpoints do not.
      return verdict(check.status, { headSha, conditions: [], issues: [] }, pullRequest);
    }
    return "SonarCloud did not identify the analysis commit; no exact-SHA GitHub verdict was available.";
  }
  if (analysis.sha !== headSha) return "SonarCloud has not analysed the requested commit yet.";
  const { status, conditions } = await api.status();
  if (status !== "OK" && status !== "ERROR") return "SonarCloud has no quality gate verdict yet.";
  if (analysis.gateStatus !== undefined && analysis.gateStatus !== status) return "SonarCloud verdicts do not agree yet.";
  const issues = status === "OK" ? await api.issues() : [];
  if (!sameAnalysis(analysis, await api.analysis())) return "SonarCloud analysis changed while reading the gate.";
  if (status === "ERROR") return { failure: { status: "failed", headSha, conditions, issues }, analysis };
  return verdict("passed", { headSha, conditions, issues }, pullRequest);
}

async function poll(options: GateOptions, signal: AbortSignal, note: (reason: string) => void): Promise<Inspection> {
  const api = sonarApi(options.projectKey, options.pullRequest, options.fetch ?? fetch, signal);
  let failures = 0;
  while (true) {
    signal.throwIfAborted();
    let wait = options.pollMs;
    try {
      const result = await inspect(api, options, signal);
      if (typeof result !== "string") return result;
      note(result);
      failures = 0;
    } catch (error) {
      signal.throwIfAborted();
      note(error instanceof Error ? oneLine(error.message) : "Could not read the quality gate.");
      if (error instanceof SonarRequestError) {
        const backoff = Math.min(60_000, options.pollMs * 2 ** Math.min(++failures, 16));
        wait = Math.max(wait, backoff, error.retryAfterMs);
      } else {
        failures = 0;
      }
    }
    options.onActivity?.("waiting");
    await waitUntil(Date.now() + Math.min(wait, 2_147_483_647), signal);
    options.onActivity?.("work");
  }
}

export function waitForGate(options: GateOptions): Promise<GateResult> {
  return readGate(options, false);
}

interface ProbeReceipt { projectKey: string; pullRequest: number; headSha: string; result: GateResult }

export async function probeGate(options: GateOptions, receiptPath: string): Promise<GateResult> {
  options.signal?.throwIfAborted();
  const { projectKey, pullRequest, headSha } = options;
  const receipt = readJson<ProbeReceipt>(receiptPath);
  if (receipt) {
    if (receipt.projectKey !== projectKey || receipt.pullRequest !== pullRequest || receipt.headSha !== headSha) {
      throw new Error("Gate receipt does not match the requested analysis.");
    }
    const { result } = receipt;
    if (result.status === "unavailable") return result;
    if (result.headSha !== headSha) throw new Error("Gate receipt has the wrong analysis commit.");
    if (result.status === "failed") return result;
    if (result.status !== "passed" || result.pullRequest !== pullRequest) throw new Error("Invalid gate receipt verdict.");
    // Only this module writes the private receipt, after validating the analysis.
    const { conditions, issues } = result;
    return verdict("passed", { headSha, conditions, issues }, pullRequest);
  }
  const result = await readGate(options, true);
  options.signal?.throwIfAborted();
  writeJson(receiptPath, { projectKey, pullRequest, headSha, result });
  return result;
}

async function inspectOnce(options: GateOptions, signal: AbortSignal): Promise<Inspection> {
  try {
    const api = sonarApi(options.projectKey, options.pullRequest, options.fetch ?? fetch, signal);
    const result = await inspect(api, options, signal);
    return typeof result === "string" ? { status: "unavailable", reason: result } : result;
  } catch (error) {
    return { status: "unavailable", reason: error instanceof Error ? oneLine(error.message) : "Could not read the quality gate." };
  }
}

async function readGate(options: GateOptions, once: boolean): Promise<GateResult> {
  options = { ...options };
  checkSha(options.headSha);
  checkPrNumber(options.pullRequest);
  if (!/^[A-Za-z0-9_.:-]{1,400}$/.test(options.projectKey)) throw new Error("Invalid SonarCloud project key.");
  for (const ms of [options.timeoutMs, options.pollMs]) {
    if (!Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647) throw new Error("Invalid quality gate timer.");
  }
  const timeout = new AbortController();
  const deadline = Date.now() + options.timeoutMs;
  void waitUntil(deadline, timeout.signal).then(() => timeout.abort(), () => {});
  const signal = options.signal ? AbortSignal.any([timeout.signal, options.signal]) : timeout.signal;
  let reason = "No quality gate response.";
  const unavailable = (): GateResult => ({
    status: "unavailable", reason: options.signal?.aborted ? "Quality gate wait cancelled." : `Quality gate timed out. ${reason}`,
  });
  let onAbort: (() => void) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let activity: "work" | "waiting" = "work";
  const onActivity = (next: typeof activity): void => {
    activity = next;
    options.onActivity?.(next);
    if (next === "waiting" && options.onHeartbeat && heartbeat === undefined) {
      heartbeat = setInterval(() => { if (!signal.aborted) options.onHeartbeat?.(activity); }, 60_000);
    }
  };
  try {
    if (signal.aborted) return unavailable();
    const stopped = new Promise<GateResult>((resolve) => {
      onAbort = () => resolve(unavailable());
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const reading = once ? inspectOnce(options, signal) : poll({ ...options, onActivity }, signal, (message) => { reason = message; });
    const result = await Promise.race([stopped, reading]);
    if (signal.aborted || Date.now() >= deadline) return unavailable();
    if (!("failure" in result)) return result;
    const failure = await enrich(options, result, signal);
    return options.signal?.aborted ? unavailable() : failure;
  } finally {
    clearInterval(heartbeat);
    if (onAbort) signal.removeEventListener("abort", onAbort);
    timeout.abort();
  }
}

