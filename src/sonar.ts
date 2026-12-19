import { setTimeout as delay } from "node:timers/promises";
import { checkPrNumber, checkSha, oneLine } from "./publish-values.ts";
import { sonarApi, SonarRequestError } from "./sonar-api.ts";
import type { GateCondition, SonarIssue } from "./sonar-api.ts";

export type { GateCondition, SonarIssue } from "./sonar-api.ts";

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

export type GateResult = GatePass | (GateDetails & { readonly status: "failed" })
  | { readonly status: "unavailable"; readonly reason: string };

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

type Poll = GateResult | string;

async function inspect(api: ReturnType<typeof sonarApi>, options: GateOptions, signal: AbortSignal): Promise<Poll> {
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
  const issues = await api.issues();
  const confirmed = await api.analysis();
  if (confirmed?.sha !== headSha || confirmed.date !== analysis.date || confirmed.gateStatus !== analysis.gateStatus) {
    return "SonarCloud analysis changed while reading findings.";
  }
  return verdict(status === "OK" ? "passed" : "failed", { headSha, conditions, issues }, pullRequest);
}

async function poll(options: GateOptions, signal: AbortSignal, note: (reason: string) => void): Promise<GateResult> {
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
    await delay(Math.min(wait, 2_147_483_647), undefined, { signal });
    options.onActivity?.("work");
  }
}

export async function waitForGate(options: GateOptions): Promise<GateResult> {
  options = { ...options };
  checkSha(options.headSha);
  checkPrNumber(options.pullRequest);
  if (!/^[A-Za-z0-9_.:-]{1,400}$/.test(options.projectKey)) throw new Error("Invalid SonarCloud project key.");
  for (const ms of [options.timeoutMs, options.pollMs]) {
    if (!Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647) throw new Error("Invalid quality gate timer.");
  }
  const timeout = new AbortController();
  const deadline = performance.now() + options.timeoutMs;
  const timer = setTimeout(() => timeout.abort(), options.timeoutMs);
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
    const result = await Promise.race([stopped, poll({ ...options, onActivity }, signal, (message) => { reason = message; })]);
    return signal.aborted || performance.now() >= deadline ? unavailable() : result;
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
    timeout.abort();
  }
}

export function formatFindings(result: GateResult): string {
  if (result.status === "unavailable") return `Quality gate unavailable: ${oneLine(result.reason)}`;
  const conditions = result.conditions.filter(({ status }) => status === "ERROR").slice(0, 10).map((row) => {
    const values = [row.actualValue, row.comparator, row.errorThreshold].filter(Boolean).join(" ");
    return `- ${oneLine(row.metricKey ?? "Unknown metric")}${values ? `: ${oneLine(values)}` : ""}`;
  });
  const issues = result.issues.slice(0, 15).map((row) => {
    const path = oneLine(row.path ?? "Unknown file");
    return `- ${path}${row.line ? `:${row.line}` : ""} ${oneLine(row.rule ?? "Unknown rule")}: ${oneLine(row.message ?? "")}`;
  });
  const remaining = result.issues.length - issues.length;
  return [
    `Quality gate ${result.status}.`, ...conditions, ...issues, ...(remaining > 0 ? [`- ${remaining} more issues.`] : []),
  ].join("\n");
}
