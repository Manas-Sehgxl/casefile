import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { batteryWarning, holdSleepInhibitor } from "../src/night-power.ts";
import { executable, fakeBin } from "./fake-gh.ts";

async function tempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "casefile-power-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function fakeInhibitor(dir: string): Promise<string> {
  await executable(dir, "systemd-inhibit", String.raw`
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
assert.ok(args.includes('--what=sleep:idle') && args.includes('--mode=block'));
const [exe, ...argv] = args.slice(args.indexOf('--') + 1);
spawn(exe, argv, { stdio: 'inherit' }).once('close', (code) => {
  assert.equal(code, 0);
  writeFileSync(join(__dirname, 'released'), 'yes');
});
`);
  return join(dir, "systemd-inhibit");
}

const linux = { skip: process.platform !== "linux", timeout: 10_000 };

async function checkRelease(dir: string, signal: AbortSignal) {
  for (;;) {
    try { assert.equal(await readFile(join(dir, "released"), "utf8"), "yes"); return; }
    catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error; }
    await delay(20, undefined, { signal });
  }
}

test("resolves the inhibitor from PATH and holds it until normal release", linux, async (t) => {
  const dir = await fakeBin(t);
  await fakeInhibitor(dir);
  const warnings: string[] = [];
  const release = await holdSleepInhibitor(undefined, (message) => warnings.push(message));
  try { await assert.rejects(readFile(join(dir, "released")), { code: "ENOENT" }); }
  finally { release(); }
  await checkRelease(dir, t.signal);
  assert.deepEqual(warnings, []);
});

test("SIGKILL of the inhibitor owner closes the pipe and releases the inhibitor", linux, async (t) => {
  const dir = await tempDir(t);
  const module = new URL("../src/night-power.ts", import.meta.url).href;
  const exe = await fakeInhibitor(dir);
  const child = spawn(process.execPath, ["--input-type=module", "--eval",
    `import { holdSleepInhibitor } from ${JSON.stringify(module)};
     await holdSleepInhibitor(${JSON.stringify(exe)}, () => process.exit(1)); console.log('holding');`],
  { stdio: ["ignore", "pipe", "inherit"], signal: t.signal, killSignal: "SIGKILL" });
  const exited = once(child, "exit");
  try {
    const [message] = await Promise.race([once(child.stdout, "data"), exited]);
    assert.match(String(message), /^holding/);
    await assert.rejects(readFile(join(dir, "released")), { code: "ENOENT" });
  } finally { child.kill("SIGKILL"); }
  assert.deepEqual(await exited, [null, "SIGKILL"]);
  await checkRelease(dir, t.signal);
});

test("warns once when no inhibitor is available", linux, async (t) => {
  const dir = await tempDir(t);
  const warnings: string[] = [];
  const release = await holdSleepInhibitor(join(dir, "missing"), (message) => warnings.push(message), "sample");
  release();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /^sample: Could not inhibit sleep and idle/);
});

test("warns once when the inhibitor is only on a relative PATH entry", linux, async (t) => {
  const dir = await fakeBin(t);
  await fakeInhibitor(dir);
  process.env.PATH = relative(process.cwd(), dir);
  const warnings: string[] = [];
  const release = await holdSleepInhibitor(undefined, (message) => warnings.push(message));
  release();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /^casefile: Could not inhibit sleep and idle/);
});

test("battery warning uses discharging batteries and tolerates missing or invalid files", async (t) => {
  const dir = await tempDir(t);
  assert.equal(batteryWarning(join(dir, "missing")), undefined);
  const battery = join(dir, "BAT0");
  await mkdir(battery);
  await writeFile(join(battery, "type"), "Battery\n");
  await writeFile(join(battery, "status"), "Charging\n");
  assert.equal(batteryWarning(dir), undefined);
  await writeFile(join(battery, "status"), "Discharging\n");
  await writeFile(join(battery, "capacity"), "150\n");
  assert.match(batteryWarning(dir) ?? "", /^casefile: Running on battery \(charge unavailable\)/);
  await writeFile(join(battery, "capacity"), "43\n");
  assert.match(batteryWarning(dir, "sample") ?? "", /^sample: Running on battery \(43% charge\)/);
});
