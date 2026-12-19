import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentOptions, Reading } from "./crew-agents.ts";
import type { Baseline, CrewGo } from "./crew-go.ts";
import { readJson, writeJson } from "./durable.ts";
import type { HistoryResult } from "./history.ts";
import type { Report } from "./prompts/crew.ts";
import type { Target, NightConfig } from "./night-config.ts";
import type { Publisher, PullRequest } from "./publisher.ts";
import type { Verdict } from "./verdict.ts";
import type { CaseEventDetails } from "./run-log.ts";

export type Step = "read" | "reproduce" | "challenge" | "history" | "fix" | "verify" | "gate" | "finish";
export type Outcome = "fixed" | "fix_unchecked" | "fix_failed" | "gate_unavailable" | "cannot_tell" | "not_reproduced" | "reproduction_disputed" | "error";
export interface Reproduction { source: string; output: string }
export interface Candidate { dir: string; sha: string; changes: string[] }
export interface CaseState {
  report: Report;
  target: Target;
  step: Step;
  outcome?: Outcome;
  reason?: string;
  errorKind?: "infrastructure" | "refused";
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
  pr?: PullRequest;
  attempts: string[];
  feedback: string;
}

export interface CaseOptions {
  id: string;
  target: Target;
  report: Report;
  dir: string;
  agents: AgentOptions;
  go: CrewGo;
  baseline: () => Promise<Baseline>;
  config: NightConfig;
  publisher?: Publisher;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  event: (step: Step, message: string, details?: CaseEventDetails) => void;
}

export class CaseContext {
  readonly options: CaseOptions;
  readonly state: CaseState;
  readonly branch: string;

  constructor(options: CaseOptions) {
    this.options = options;
    mkdirSync(options.dir, { recursive: true, mode: 0o700 });
    this.branch = `casefile/${options.id}`;
    this.state = readCase(options.dir) ?? {
      target: options.target, report: options.report, step: "read", reproAttempt: 0, fixAttempt: 0, disputed: false, attempts: [], feedback: "",
    };
    if (this.state.target.headSha !== options.target.headSha) throw new Error("Case target head changed while the case is active.");
  }

  save(change: Partial<CaseState>): void {
    Object.assign(this.state, change);
    writeJson(join(this.options.dir, "case.json"), this.state);
  }

  finish(outcome: Outcome, reason?: string): void { this.save({ outcome, reason }); }

  transition(step: Step): void {
    if (this.state.outcome) return;
    this.save({ step });
    this.options.event(step, "Started.");
  }

  async once<T>(name: string, work: () => Promise<T>): Promise<T> {
    this.options.signal?.throwIfAborted();
    const path = join(this.options.dir, `${name}.json`);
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

export function readCase(dir: string): CaseState | undefined { return readJson<CaseState>(join(dir, "case.json")); }
