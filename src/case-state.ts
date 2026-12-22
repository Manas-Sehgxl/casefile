import { mkdirSync } from "node:fs";
import { pathWithin } from "./night-paths.ts";
import type { AgentOptions, Reading } from "./crew-agents.ts";
import type { Baseline, CrewGo } from "./crew-go.ts";
import { readJson, writeJson } from "./durable.ts";
import type { HistoryResult } from "./history.ts";
import type { Report } from "./prompts/crew.ts";
import type { Target, NightConfig } from "./night-config.ts";
import type { Publisher, PullRequest } from "./publisher.ts";
import { checkBranch } from "./publisher-command.ts";
import type { Regression } from "./regression.ts";
import type { Verdict } from "./verdict.ts";
import type { CaseEventDetails } from "./run-log.ts";
import type { ModelChoice } from "./model-choice.ts";

export type Step = "read" | "reproduce" | "challenge" | "history" | "fix" | "verify" | "gate" | "finish";
export type Outcome = "fixed" | "fix_unchecked" | "fix_failed" | "gate_unavailable" | "cannot_tell" | "not_reproduced" | "reproduction_disputed" | "error";
export interface Reproduction { source: string; output: string }
export interface Candidate { dir: string; sha: string; changes: string[]; regression?: Regression }
export interface GateRecheck { at: number; attempt: number }
interface LateGate extends GateRecheck { status: "passed" | "failed" }
export interface CaseState {
  report: Report;
  target: Target;
  model?: ModelChoice;
  step: Step;
  outcome?: Outcome;
  reason?: string;
  errorKind?: "infrastructure" | "refused";
  branch?: string;
  reproChecked?: boolean;
  fixChecked?: boolean;
  retried?: boolean;
  reading?: Reading;
  repro?: Reproduction;
  history?: HistoryResult;
  reproAttempt: number;
  fixAttempt: number;
  disputed: boolean;
  accepted?: boolean;
  candidate?: Candidate;
  verified?: boolean;
  gatePassed?: boolean;
  gateFailures?: string[];
  lateGate?: LateGate;
  pr?: PullRequest;
  attempts: string[];
  feedback: string;
  completions?: string[];
}

export interface CaseOptions {
  id: string;
  nightId: string;
  target: Target;
  report: Report;
  dir: string;
  agents: AgentOptions;
  go: CrewGo;
  baseline: () => Promise<Baseline>;
  config: NightConfig;
  publisher?: Publisher;
  recheck?: GateRecheck;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  event: (step: Step, message: string, details?: CaseEventDetails) => void;
  pace?: () => Promise<void>;
}

export class CaseContext {
  readonly options: CaseOptions;
  readonly state: CaseState;
  readonly branch: string;

  constructor(options: CaseOptions) {
    this.options = options;
    mkdirSync(options.dir, { recursive: true, mode: 0o700 });
    const saved = readCase(options.dir);
    this.branch = saved?.branch ?? (saved ? `casefile/${options.id}` : `casefile/${options.nightId}/${options.id}`);
    checkBranch(this.branch);
    this.state = saved ?? {
      target: options.target, report: options.report, model: options.agents.model, step: "read", reproAttempt: 0, fixAttempt: 0, disputed: false, attempts: [], feedback: "",
    };
    this.state.branch = this.branch;
    if (this.state.target.headSha !== options.target.headSha) throw new Error("Case target head changed while the case is active.");
    if ((this.state.target.moduleDir ?? ".") !== (options.target.moduleDir ?? ".")) throw new Error("Case target moduleDir changed while the case is active.");
  }

  save(change: Partial<CaseState>): void {
    Object.assign(this.state, change);
    writeJson(pathWithin(this.options.dir, "case.json"), this.state);
  }

  complete(change: Partial<CaseState>, attempt?: number): void {
    const step = change.step ?? this.state.step;
    const name = attempt === undefined ? step : `${step}-${attempt}`;
    this.save({ ...change, completions: [...(this.state.completions ?? []), name] });
  }

  finish(outcome: Outcome, reason?: string): void { this.complete({ outcome, reason }); }

  async transition(step: Step): Promise<void> {
    if (this.state.outcome) return;
    this.save({ step });
    this.options.event(step, "Started.");
    await this.options.pace?.();
  }

  async once<T>(name: string, work: () => Promise<T>): Promise<T> {
    this.options.signal?.throwIfAborted();
    const path = pathWithin(this.options.dir, `${name}.json`);
    const saved = readJson<T>(path);
    if (saved !== undefined) return saved;
    const result = await work();
    writeJson(path, result);
    return result;
  }

  reproVerdict(name: string, work: () => Promise<{ verdict: Verdict; output: string }>) {
    return this.once(name, work);
  }
}

export function readCase(dir: string): CaseState | undefined {
  const state = readJson<CaseState>(pathWithin(dir, "case.json"));
  const history = state?.history;
  if (state && history?.kind === "always_broken" && (history.oldestBad.tag === "HEAD" || history.oldestBad.sha === state.target.headSha)) {
    state.history = { kind: "history_unknown", steps: history.steps, untestableReleases: history.olderUntestable };
  }
  return state;
}
