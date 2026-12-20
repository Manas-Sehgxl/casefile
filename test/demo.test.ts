import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readJson } from "../src/durable.ts";
import type { NightConfig } from "../src/night-config.ts";
import { loadNightConfig } from "../src/night-config.ts";

const worker = fileURLToPath(new URL("./demo-worker.ts", import.meta.url));

function run(state: string, option?: string) {
  const result = spawnSync(process.execPath, [worker, ...(option ? [option] : [])], { cwd: state, encoding: "utf8", timeout: 20_000 });
  if (result.error) throw result.error;
  const output = result.stdout;
  const diagnostics = output + result.stderr;
  assert.match(output, /Go checks use recorded results/, diagnostics);
  if (option) assert.equal(result.signal, "SIGKILL", diagnostics);
  else {
    assert.equal(result.status, 0, diagnostics);
    assert.match(output, /Local pull requests: 2 \(0 duplicates\)/);
    assert.match(output, /Check passed\./);
  }
  return output;
}

function onlyNight(config: NightConfig): string {
  const [id, ...others] = readdirSync(config.runsDir);
  assert.ok(id);
  assert.deepEqual(others, []);
  return join(config.runsDir, id);
}

test("demo resumes the real night after SIGKILL in every stage and resets to the same history", { timeout: 55_000 }, (t) => {
  const state = mkdtempSync(join(tmpdir(), "casefile-demo-"));
  const cwd = process.cwd();
  t.after(() => rmSync(state, { recursive: true, force: true }));
  const loadConfig = () => {
    process.chdir(join(state, "work"));
    try { return loadNightConfig("config.json"); }
    finally { process.chdir(cwd); }
  };
  for (const stage of ["read", "reproduce", "challenge", "history", "fix", "verify", "gate", "finish", "report"]) {
    const output = run(state, stage);
    if (stage === "fix") assert.match(output, /Carrying on from bisect step 4\. Steps 1 to 3 are not repeated\./);
  }
  const config = loadConfig();
  const completed = run(state);
  assert.match(completed, /demo-1 gate-2: 1/);
  const night = onlyNight(config);
  const log = readFileSync(join(night, "night.log"), "utf8");
  assert.match(log, /bisect step 3, .*bug \(cached\)/);
  assert.match(log, /gate\s+work\s+Attempt 1: failed/);
  assert.equal(log.match(/Process stopped at/g)?.length, 9);
  assert.ok(readJson(join(config.stateDir, "cases", "demo-1", "checkpoint.json")));
  assert.match(readFileSync(join(night, "report.html"), "utf8"), /Double is off by one/);
  assert.doesNotMatch(run(state), /Started\./);
  assert.equal(onlyNight(config), night);

  run(state, "reset");
  const reset = loadConfig();
  assert.equal(reset.targets[0]?.headSha, config.targets[0]?.headSha);
  assert.doesNotMatch(readFileSync(join(onlyNight(reset), "night.log"), "utf8"), /Process stopped at/);
});
