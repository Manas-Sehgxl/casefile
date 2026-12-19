import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runGo } from "../src/go-runner.ts";

const fake = String.raw`
const { spawn } = require('node:child_process');
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
appendFileSync(join(__dirname, 'commands'), JSON.stringify(args) + '\n');
if (args[0] === 'kill') process.exit(0);
if (args.includes('./casefile_repro')) {
  const dir = args[args.indexOf('-v') + 1].slice(0, -':/work'.length);
  const repro = readFileSync(join(dir, 'casefile_repro', 'repro_test.go'), 'utf8');
  if (!repro.includes('func TestRepro')) process.exit(2);
  const bad = readFileSync(join(dir, 'status'), 'utf8') === 'bug';
  const emit = (Action, Output) => console.log(JSON.stringify({ Action, Output, Package: 'example.org/go/casefile_repro', Test: 'TestRepro' }));
  emit('run');
  if (bad) emit('output', 'CASEFILE_BUG: fake symptom');
  emit(bad ? 'fail' : 'pass');
  process.exitCode = bad ? 1 : 0;
} else if (args.includes('wait')) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 500)'], { stdio: 'inherit' });
  writeFileSync(join(__dirname, 'pids'), JSON.stringify([process.pid, child.pid]));
  setInterval(() => {}, 500);
} else {
  process.stdout.write('HEAD-' + 'a'.repeat(9000), () => process.stderr.write('b'.repeat(9000) + '-TAIL'));
  process.exitCode = 1;
}
`;

async function fakePodman(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "casefile-podman-"));
  const path = process.env.PATH;
  t.after(async () => {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(join(dir, "podman"), `#!${process.execPath}\n${fake}`, { mode: 0o700 });
  process.env.PATH = [dir, path].filter(Boolean).join(delimiter);
  return {
    dir,
    options: { dir, cacheDir: dir, timeoutMs: 5_000 },
    async commands(): Promise<string[][]> {
      return (await readFile(join(dir, "commands"), "utf8")).trim().split("\n").map((line) => JSON.parse(line) as string[]);
    },
  };
}

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
}

function stopped(pid: number): boolean {
  try {
    return execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).trim().startsWith("Z");
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 1) return true;
    throw error;
  }
}

async function assertStopped(dir: string): Promise<void> {
  const pids = JSON.parse(await readFile(join(dir, "pids"), "utf8")) as number[];
  assert.equal(pids.length, 2);
  assert.ok(pids.every(stopped));
}

test("passes isolation flags and bounds combined output while keeping both ends", async (t) => {
  const { options, commands } = await fakePodman(t);
  const runOptions = { ...options, cpus: 1.5, image: "local/go:test", maxOutputBytes: 256 };
  const results = await Promise.all([runGo(["test", "-json"], runOptions), runGo(["test", "-json"], runOptions)]);
  for (const result of results) {
    assert.equal(result.exitCode, 1);
    assert.equal(result.timedOut, false);
    assert.ok(result.durationMs >= 0);
    assert.equal(Buffer.byteLength(result.output), 256);
    assert.match(result.output, /^HEAD-a+\n\[casefile: output truncated\]\nb+-TAIL$/);
  }
  const [first, second] = await commands();
  assert.ok(first && second);
  assert.notEqual(flag(first, "--name"), flag(second, "--name"));
  assert.equal(flag(first, "--network"), "none");
  assert.equal(flag(first, "--cap-drop"), "all");
  assert.equal(flag(first, "--memory"), "4g");
  assert.equal(flag(first, "--cpus"), "1.5");
  assert.ok(first.includes("--pull=never"));
  assert.ok(first.includes("GOPROXY=off"));
  assert.deepEqual(first.slice(-4), ["local/go:test", "go", "test", "-json"]);
});

test("timeout kills the Podman process group and the named container", { timeout: 5_000 }, async (t) => {
  const { dir, options, commands } = await fakePodman(t);
  const result = await runGo(["test", "wait"], { ...options, timeoutMs: 1_000 });
  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, null);
  const [run, kill] = await commands();
  assert.deepEqual(kill, ["kill", flag(run!, "--name")]);
  await assertStopped(dir);
});

test("abort kills the Podman process group and the named container", { timeout: 6_000 }, async (t) => {
  const { dir, options, commands } = await fakePodman(t);
  const controller = new AbortController();
  const stopped = assert.rejects(runGo(["test", "wait"], { ...options, signal: controller.signal }), { name: "AbortError" });
  for (let i = 0; i < 80; i++) {
    if (await readFile(join(dir, "pids"), "utf8").catch(() => "")) break;
    await delay(25);
  }
  controller.abort();
  await stopped;
  const [run, kill] = await commands();
  assert.deepEqual(kill, ["kill", flag(run!, "--name")]);
  await assertStopped(dir);
});

test("rejects unsafe mount, image and command values before launching", async (t) => {
  const { dir, options } = await fakePodman(t);
  const unsafe = join(dir, "mount:ro");
  await mkdir(unsafe);
  await assert.rejects(runGo(["test"], { ...options, dir: unsafe }), /mount directory/);
  await assert.rejects(runGo(["test"], { ...options, image: "--privileged" }), /image/);
  await assert.rejects(runGo(["-test"], options), /Go arguments/);
  await assert.rejects(readFile(join(dir, "commands")), { code: "ENOENT" });
});

test("CLI emits timestamped progress and resumes from its state directory", async (t) => {
  const { dir, commands } = await fakePodman(t);
  const repo = join(dir, "repo");
  const state = join(dir, "state");
  const repro = join(dir, "repro.go");
  await mkdir(repo);
  await writeFile(repro, 'package casefile_repro_test\nimport "testing"\nfunc TestRepro(t *testing.T) {}\n');
  await writeFile(join(repo, "go.mod"), "module example.org/go\n");
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "--template=");
  for (const status of ["good", "bug"]) {
    await writeFile(join(repo, "status"), status);
    git("add", "go.mod", "status");
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "commit", "-qm", status);
    if (status === "good") git("tag", "v1.0.0");
  }
  const head = git("rev-parse", "HEAD");
  const cli = fileURLToPath(new URL("../src/cli-history.ts", import.meta.url));
  const args = [cli, "--repo", repo, "--head", head, "--repro", repro, "--state", state];
  const exec = promisify(execFile);
  const first = (await exec(process.execPath, args)).stdout.trim().split("\n");
  assert.match(first[0]!, /^\d{4}-\d\d-\d\dT\S+Z \{"type":"bisect_step"/);
  assert.equal(JSON.parse(first.at(-1)!).sha, head);
  assert.equal((await commands()).length, 2);
  const resumed = (await exec(process.execPath, args)).stdout.trim().split("\n");
  assert.match(resumed[0]!, /"cached":true/);
  assert.equal(resumed.at(-1), first.at(-1));
  assert.equal((await commands()).length, 2);
});
