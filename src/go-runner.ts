import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { checkPath } from "./history-git.ts";
import { program } from "./programs.ts";
import { posix } from "node:path";
import { checkoutModuleDir, readModuleDir } from "./module-dir.ts";

const exec = promisify(execFile);
const truncation = Buffer.from("\n[casefile: output truncated]\n");

export interface GoRunOptions {
  dir: string;
  moduleDir?: string;
  cacheDir: string;
  timeoutMs: number;
  cpus?: number;
  image?: string;
  maxOutputBytes?: number;
  signal?: AbortSignal;
  download?: boolean;
  readOnlyCache?: boolean;
}

export interface GoRunResult {
  exitCode: number | null;
  timedOut: boolean;
  output: string;
  durationMs: number;
}

function outputCapture(limit: number): { add: (chunk: Buffer) => void; text: () => string } {
  const head = Buffer.alloc(Math.floor((limit - truncation.length) / 2));
  const tail = Buffer.alloc(limit - head.length);
  let size = 0;
  let cursor = 0;
  return {
    add(chunk) {
      const headSize = chunk.copy(head, Math.min(size, head.length));
      size += chunk.length;
      const rest = chunk.subarray(Math.max(headSize, chunk.length - tail.length));
      const first = rest.copy(tail, cursor);
      rest.copy(tail, 0, first);
      cursor = (cursor + rest.length) % tail.length;
    },
    text() {
      if (size <= head.length) return head.subarray(0, size).toString();
      if (size <= limit) return Buffer.concat([head, tail.subarray(0, size - head.length)]).toString();
      const start = (cursor + truncation.length) % tail.length;
      const end = start < cursor ? tail.subarray(start, cursor) : tail.subarray(start);
      const wrapped = start < cursor ? Buffer.alloc(0) : tail.subarray(0, cursor);
      return Buffer.concat([head, truncation, end, wrapped]).toString();
    },
  };
}

async function mountDir(path: string): Promise<string> {
  checkPath(path);
  const resolved = await realpath(path);
  checkPath(resolved);
  if (resolved.includes(":") || !(await stat(resolved)).isDirectory()) throw new Error("Invalid Podman mount directory.");
  return resolved;
}

function positiveInteger(value: number, limit: number, field: string): void {
  if (!Number.isInteger(value) || value < 1 || value > limit) throw new Error(`Invalid ${field}.`);
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
}

async function killContainer(podman: string, name: string): Promise<void> {
  try {
    await exec(podman, ["kill", name], { timeout: 5_000, killSignal: "SIGKILL" });
  } catch (error) {
    // --rm may already have removed a container that exited with the client.
    const result = error as { code?: unknown; stderr?: unknown };
    if (result.code !== 125 || typeof result.stderr !== "string" || !/no (such container|container with name or ID)/i.test(result.stderr)) throw error;
  }
}

export async function runGo(goArgs: readonly string[], options: GoRunOptions): Promise<GoRunResult> {
  const { signal, timeoutMs, cpus = 2, image = "docker.io/library/golang:1.26", maxOutputBytes = 1024 * 1024 } = options;
  signal?.throwIfAborted();
  if (process.platform === "win32") throw new Error("Podman runner requires POSIX process groups.");
  positiveInteger(timeoutMs, 2_147_483_647, "timeoutMs");
  positiveInteger(maxOutputBytes, 64 * 1024 * 1024, "maxOutputBytes");
  if (maxOutputBytes < 128 || !Number.isFinite(cpus) || cpus <= 0 || cpus > 512) throw new Error("Invalid runner limits.");
  if (!/^[a-z0-9][a-z0-9._:/-]*(?:@[a-z0-9]+:[a-f0-9]+)?$/i.test(image)) throw new Error("Invalid container image.");
  if (!/^[a-z][a-z0-9]*$/.test(goArgs[0] ?? "") || goArgs.some((arg) => arg.includes("\0"))) throw new Error("Invalid Go arguments.");
  const [dir, cache] = await Promise.all([mountDir(options.dir), mountDir(options.cacheDir)]);
  const moduleDir = readModuleDir(options.moduleDir);
  if (!checkoutModuleDir(dir, moduleDir)) throw new Error("No regular Go module directory in checkout.");
  signal?.throwIfAborted();
  const podman = program("podman");
  const name = `casefile-${randomUUID()}`;
  const network = options.download && goArgs.length === 3 && goArgs[0] === "mod" && goArgs[1] === "download" && goArgs[2] === "all";
  if (options.download && !network) throw new Error("Network is only available for module downloads.");
  if (options.download && options.readOnlyCache) throw new Error("Downloads require a writable module cache.");
  const cacheMount = options.readOnlyCache
    ? ["-v", `${cache}:/cache:ro`, "-e", "GOCACHE=/tmp/casefile-build", "-e", "GOPATH=/tmp/casefile-go"]
    : ["-v", `${cache}:/cache`, "-e", "GOCACHE=/cache/build", "-e", "GOPATH=/cache/go"];
  const args = ["run", "--rm", "--network", network ? "bridge" : "none", "--security-opt", "label=disable", "--cap-drop", "all",
    "--security-opt", "no-new-privileges", "--memory", "4g", "--pids-limit", "512", "--cpus", String(cpus),
    "--pull=never", "--timeout", String(Math.ceil(timeoutMs / 1000) + 1), "--name", name,
    "-v", `${dir}:/work`, ...cacheMount, "-w", posix.join("/work", moduleDir), "-e", "GOMODCACHE=/cache/mod",
    "-e", "GOFLAGS=-mod=mod", "-e", "GOTOOLCHAIN=local", "-e", network ? "GOPROXY=https://proxy.golang.org" : "GOPROXY=off", image, "go", ...goArgs];
  const started = performance.now();
  const capture = outputCapture(maxOutputBytes);
  const child = spawn(podman, args, { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let timedOut = false;
  let stopped = false;
  let stopError: unknown;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    try { killGroup(child.pid); } catch (error) { stopError = error; }
  };
  const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  let exitCode: number | null;
  try {
    child.stdout.on("data", capture.add);
    child.stderr.on("data", capture.add);
    exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    if (stopped) await killContainer(podman, name);
  }
  if (stopError) throw stopError;
  signal?.throwIfAborted();
  return { exitCode, timedOut, output: capture.text(), durationMs: Math.round(performance.now() - started) };
}
