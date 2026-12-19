import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { program } from "./programs.ts";

export interface TirionOptions {
  cwd: string;
  mode: "ask" | "build";
  timeoutMs: number;
  outputSchema?: Readonly<Record<string, unknown>>;
  signal?: AbortSignal;
  resultFile?: string;
  goCache?: string;
}

export interface TirionUsage {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
}

export interface TirionResult {
  finalText: string;
  sessionId: string;
  durationMs: number;
  usage?: TirionUsage;
}

export type TirionErrorKind =
  | "timed_out"
  | "cancelled"
  | "connection_lost"
  | "plan_limit_reached"
  | "refused"
  | "failure";

export class TirionError extends Error {
  readonly kind: TirionErrorKind;
  readonly exitCode: number | null;
  readonly resetAfterMs?: number;

  constructor(kind: TirionErrorKind, message: string, exitCode: number | null = null) {
    super(message);
    this.name = "TirionError";
    this.kind = kind;
    this.exitCode = exitCode;
    if (kind === "plan_limit_reached") this.resetAfterMs = planReset(message);
  }

  get retryable(): boolean {
    return this.kind === "connection_lost";
  }
}

function planReset(message: string): number | undefined {
  const absolute = /\bresets? at\s+(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\b/i.exec(message);
  if (absolute) return Math.max(0, Date.parse(absolute[1]!) - Date.now()) || undefined;
  const relative = /\bresets? in\s+(\d+)\s*(s|m|h)\b/i.exec(message);
  if (!relative) return;
  return Number(relative[1]) * ({ s: 1000, m: 60_000, h: 3_600_000 }[relative[2]!.toLowerCase()] ?? 0);
}

export function tirionEnv(goCache?: string): Record<string, string> {
  const allowed = new Set(["PATH", "HOME", "TMPDIR", "LANG", "TERM", "TIRION_HOME"]);
  const env = Object.fromEntries(Object.entries(process.env).filter((pair): pair is [string, string] =>
    pair[1] !== undefined && (allowed.has(pair[0]) || pair[0].startsWith("XDG_")),
  ));
  if (goCache) Object.assign(env, { GOCACHE: goCache, GOPROXY: "off", GOSUMDB: "off", GOTOOLCHAIN: "local", GOTELEMETRY: "off" });
  return env;
}

export function tirionArgs(options: TirionOptions): string[] {
  const args = ["--mode", options.mode, "--prompt", "-", "--format", "result-json", "--quiet", "--in-process"];
  if (options.mode === "ask") {
    args.push("--deny-tool", "*");
  } else {
    for (const tool of ["read_slice", "list_dir", "glob", "grep", "apply_patch", "write_file", "shell"]) args.push("--allow-tool", tool);
    args.push("--deny-tool", "web*", "--deny-tool", "mcp*", "--prompt-permission-mode", "fail-on-ask");
  }
  args.push("--no-memory-auto-save", "--ephemeral");
  if (options.resultFile) args.push("--result-file", options.resultFile);
  if (options.outputSchema !== undefined) {
    args.push("--output-schema", JSON.stringify(options.outputSchema));
  }
  return args;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function parseEnvelope(stdout: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(stdout);
    return asRecord(value) ?? {};
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {};
  }
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function readUsage(envelope: Record<string, unknown>): TirionUsage | undefined {
  const usage = asRecord(envelope.usage);
  const counts = asRecord(usage?.session) ?? asRecord(usage?.turn);
  const inputTokens = tokenCount(counts?.input_tokens);
  const outputTokens = tokenCount(counts?.output_tokens);
  const reasoningTokens = tokenCount(counts?.reasoning_output_tokens);
  if (inputTokens === undefined && outputTokens === undefined && reasoningTokens === undefined) return undefined;
  return { inputTokens, outputTokens, reasoningTokens };
}

function cancelled(): TirionError {
  return new TirionError("cancelled", "Tirion was cancelled.");
}

function exitKind(envelope: Record<string, unknown>, code: number | null, signal: NodeJS.Signals | null, detail: string): TirionErrorKind {
  const classification = envelope.exit_classification;
  if (classification === "cancelled" || code === 130 || code === 143 || signal === "SIGINT" || signal === "SIGTERM") return "cancelled";
  if (/cyber_policy|flagged/i.test(detail)) return "refused";
  if (code === 75) return "connection_lost";
  if (/\busage_limit_reached\b|\bquota exhausted; resets in\b|\bplan limit reached\b/i.test(detail)) return "plan_limit_reached";
  return "failure";
}

function finishedWorker(envelope: Record<string, unknown>, code: number | null): boolean {
  const outcome = asRecord(envelope.outcome);
  return code === 1 && envelope.exit_code === 1 && envelope.exit_classification === "incomplete"
    && outcome?.status === "incomplete" && outcome.reason === "recovery_exhausted" && envelope.stop_reason === "end_turn";
}

export function readTirionResult(
  stdout: string, stderr: string, exitCode: number | null | undefined, signal: NodeJS.Signals | null, durationMs: number,
  mode: TirionOptions["mode"] = "ask",
): TirionResult {
  const envelope = parseEnvelope(stdout);
  const code = exitCode === undefined ? (typeof envelope.exit_code === "number" ? envelope.exit_code : 0) : exitCode;
  if (signal !== null || code !== 0 || envelope.exit_classification !== "success") {
    const detail = typeof envelope.error === "string" ? envelope.error : "";
    const diagnostics = stderr.trim();
    const kind = exitKind(envelope, code, signal, `${detail}\n${diagnostics}`);
    if (kind === "refused") throw new TirionError(kind, "The model provider refused the request.", code);
    if (mode !== "build" || signal !== null || kind !== "failure" || detail || !finishedWorker(envelope, code)) {
      const message = detail || diagnostics || `unexpected result-json output (exit ${code ?? signal})`;
      throw new TirionError(kind, `Tirion: ${message}`, code);
    }
  }
  if (typeof envelope.final_text !== "string" || typeof envelope.session_id !== "string") {
    throw new TirionError("failure", "Tirion result-json is missing final_text or session_id.", code);
  }
  const usage = readUsage(envelope);
  return { finalText: envelope.final_text, sessionId: envelope.session_id, durationMs, ...(usage && { usage }) };
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

export async function runTirion(prompt: string, options: TirionOptions): Promise<TirionResult> {
  if (options.signal?.aborted) throw cancelled();
  if (process.platform === "win32") throw new TirionError("failure", "Tirion requires POSIX process groups.");
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 2_147_483_647) {
    throw new TirionError("failure", "timeoutMs must be a positive integer within Node's timer range.");
  }
  const args = tirionArgs(options);
  const executable = program("tirion");
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: options.cwd, env: tirionEnv(options.goCache), detached: true, shell: false });
    const { signal } = options;
    let stdout = "";
    let stderr = "";
    let failure: TirionError | undefined;
    const stop = (reason: TirionError): void => {
      if (failure) return;
      failure = reason;
      try {
        killGroup(child.pid);
      } catch (error) {
        reject(new TirionError("failure", `Could not terminate Tirion's process group: ${String(error)}`));
      }
    };
    const onAbort = (): void => stop(cancelled());
    const timer = setTimeout(() => stop(new TirionError("timed_out", `Tirion timed out after ${options.timeoutMs} ms.`)), options.timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.on("error", (error) => { failure ??= new TirionError("failure", `Could not start Tirion: ${error.message}`); });
    child.on("close", (code, exitSignal) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      try {
        if (failure) throw failure;
        resolve(readTirionResult(stdout, stderr, code, exitSignal, Math.round(performance.now() - started), options.mode));
      } catch (error) {
        reject(error);
      }
    });
    // Early exits may close stdin before consuming it; the exit result explains why.
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}
