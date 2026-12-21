import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { loadNightConfig, loadNightDirectories, loadTargetModuleDirs, reportDirectories } from "../src/night-config.ts";
import { caseDirectory, confinedDirectory, pathWithin } from "../src/night-paths.ts";

async function setup(t: TestContext) {
  const temp = await mkdtemp(join(tmpdir(), "casefile-config-test-"));
  const cwd = process.cwd();
  t.after(async () => { process.chdir(cwd); await rm(temp, { recursive: true, force: true }); });
  const base = await realpath(temp);
  const root = join(base, "config");
  const outside = join(base, "outside");
  await Promise.all([mkdir(root), mkdir(outside)]);
  process.chdir(root);
  const name = "night.json";
  const path = join(root, name);
  const write = (directories: Record<string, unknown>) => writeFile(path, JSON.stringify({
    targets: [{ name: "sample", repoDir: "../outside", reportsDir: "../outside", githubRepo: "crew/sample",
      sonarProjectKey: "sample", headSha: "a".repeat(40) }], publish: false, ...directories,
  }));
  return { base, root, outside, name, path, write };
}

test("night validates module directories without inspecting the live checkout", async (t) => {
  const { write, name, outside } = await setup(t);
  const target = { name: "sample", repoDir: outside, reportsDir: outside, githubRepo: "crew/sample", sonarProjectKey: "sample", headSha: "a".repeat(40) };
  await write({ targets: [target] });
  const [root] = loadNightConfig(name).targets;
  await write({ targets: [{ ...target, moduleDir: "." }] });
  assert.deepEqual(loadNightConfig(name).targets, [root]);
  await write({ targets: [{ ...target, moduleDir: "go/library-v2" }] });
  assert.equal(loadNightConfig(name).targets[0]?.moduleDir, "go/library-v2");
  for (const moduleDir of [null, 42, "", "/go", "../go", "go/..", ".git/go", "go/.hidden", "go/./lib", "C:/go", "go\\lib", "go//lib", "go/", "go\n"]) {
    await write({ targets: [{ ...target, moduleDir }] });
    assert.throws(() => loadNightConfig(name), /Invalid moduleDir/);
  }
});

test("night validates explicitly selected routes and case ids", async (t) => {
  const { write, name } = await setup(t);
  const model = { provider: "google", model: "gemini-4-neon" };
  await write({ model, caseModels: { "sample-1": model } });
  assert.deepEqual(loadNightConfig(name).caseModels, { "sample-1": model });
  for (const invalid of [null, [], { ...model, model: "hello world" }, { ...model, model: "x".repeat(81) },
    { ...model, provider: "--help" }, { ...model, provider: "../google" }, { ...model, model: "neon\n" }, { ...model, extra: true }]) {
    await write({ model: invalid });
    assert.throws(() => loadNightConfig(name), /short plain names/);
    await write({ caseModels: { "sample-1": invalid } });
    assert.throws(() => loadNightConfig(name), /short plain names/);
  }
  await write({ caseModels: { "../sample-1": model } });
  assert.throws(() => loadNightConfig(name), /Invalid case id/);
});

function bothReject(name: string, reason: RegExp): void {
  assert.throws(() => loadNightConfig(name), reason);
  assert.throws(() => loadNightDirectories(name), reason);
}

function configFileReject(path: string, reason: RegExp): void {
  bothReject(path, reason);
  assert.throws(() => loadTargetModuleDirs(path), reason);
  assert.throws(() => reportDirectories(path), reason);
}

test("config loaders accept only plain .json names", async (t) => {
  const { path, write } = await setup(t);
  await write({});
  for (const input of [path, "./night.json", "sub/night.json", "../outside/night.json", "sub\\night.json",
    "night.txt", "night file.json", "night\n.json", "night.json\n", "nïght.json", ""]) {
    configFileReject(input, /plain \.json config file name/);
  }
});

test("night, status, prepare, report, and score reject config paths at the CLI", async (t) => {
  const { root, write } = await setup(t);
  await write({});
  const id = "20260101T000000000Z";
  for (const [script, ...args] of [["night"], ["night", "status"], ["night", "prepare"],
    ["report", id], ["score", "--night", id], ["score", "prepare"]] as const) {
    const entry = fileURLToPath(new URL(`../src/${script}.ts`, import.meta.url));
    assert.throws(() => execFileSync(process.execPath, [entry, ...args, "--config", "./night.json"], {
      cwd: root, env: { ...process.env, CASEFILE_ANSWERS: "unused.json" }, stdio: "pipe",
    }), /plain \.json config file name/);
  }
});

test("night config refuses links leading outside the working directory", async (t) => {
  const { root, outside } = await setup(t);
  const path = join(outside, "night.json");
  await writeFile(path, "{}");
  await symlink(path, join(root, "linked.json"));
  await symlink(path, join(root, "casefile.config.json"));
  const reason = /must stay inside the current working directory/;
  configFileReject("linked.json", reason);
  assert.throws(() => loadTargetModuleDirs(), reason);
  assert.throws(() => reportDirectories(), reason);
});

test("optional config loaders fall back only when the default is absent", async (t) => {
  const { root, name, path, write } = await setup(t);
  const defaultPath = join(root, "casefile.config.json");
  assert.deepEqual(loadTargetModuleDirs(), new Map());
  assert.deepEqual(reportDirectories(), { stateDir: join(root, ".casefile"), runsDir: join(root, "runs") });
  assert.throws(() => loadTargetModuleDirs(name), { code: "ENOENT" });
  assert.throws(() => reportDirectories(name), { code: "ENOENT" });
  await symlink(path, defaultPath);
  assert.throws(() => loadTargetModuleDirs(), { code: "ENOENT" });
  assert.throws(() => reportDirectories(), { code: "ENOENT" });
  await write({ targets: [{ name: "sample", moduleDir: "go/library" }] });
  assert.deepEqual(loadTargetModuleDirs(), new Map([["sample", "go/library"]]));
  assert.deepEqual(reportDirectories(), { stateDir: join(root, ".casefile"), runsDir: join(root, "runs") });
});

test("a matching directory name prefix is not enough for containment", async (t) => {
  const { base } = await setup(t);
  const root = join(base, "night");
  const sibling = join(base, "night-other");
  await Promise.all([mkdir(root), mkdir(sibling)]);
  const path = join(sibling, "x.json");
  await writeFile(path, "{}");
  await symlink(path, join(root, "linked.json"));
  process.chdir(root);
  configFileReject("linked.json", /must stay inside the current working directory/);
  assert.throws(() => confinedDirectory(root, path), /must stay inside the config directory/);
  assert.throws(() => pathWithin(root, "..", "night-other", "x.json"), /Invalid path component/);
});

test("night config refuses state or runs outside the working directory", async (t) => {
  const { outside, name, write } = await setup(t);
  await write({ stateDir: "../outside/missing" });
  bothReject(name, /must stay inside the config directory/);
  await write({ runsDir: outside });
  bothReject(name, /must stay inside the config directory/);
});

test("night config and derived case paths refuse links leading outside", async (t) => {
  const { root, outside, name, write } = await setup(t);
  await symlink(outside, join(root, "escape"));
  await write({ runsDir: "escape/not-created" });
  bothReject(name, /must stay inside the config directory/);
  await write({ stateDir: "escape" });
  bothReject(name, /must stay inside the config directory/);
  await write({ stateDir: "state" });
  const { stateDir } = loadNightConfig(name);
  await mkdir(stateDir);
  await symlink(outside, join(stateDir, "cases"));
  assert.throws(() => caseDirectory(stateDir, "sample-1"), /symbolic link/);
  assert.throws(() => caseDirectory(stateDir, "../sample-1"), /Invalid case id/);
});

test("night config requires a regular .json file", async (t) => {
  const { name, path, root } = await setup(t);
  await mkdir(path);
  configFileReject(name, /regular \.json config file/);
  await writeFile(join(root, "night.txt"), "{}");
  await symlink("night.txt", join(root, "linked.json"));
  configFileReject("linked.json", /regular \.json config file/);
});

test("supervision labels the night with known target names", async (t) => {
  const { name, write } = await setup(t);
  await write({ targets: [{ name: "sample" }, { name: "other" }, { name: "invalid\n" }] });
  assert.equal(loadNightDirectories(name).targetLabel, "sample, other");
  await write({ targets: [] });
  assert.equal(loadNightDirectories(name).targetLabel, undefined);
});

test("a config symlink into a subdirectory does not change the root", async (t) => {
  const { base, root, outside, path, write } = await setup(t);
  await write({ stateDir: "alias/state" });
  await mkdir(join(root, "managed"));
  await symlink("managed", join(root, "alias"));
  const name = "Night-1_local.json";
  await symlink(root, join(base, "cwd"));
  await mkdir(join(root, "nested"));
  await rename(path, join(root, "nested", "night.json"));
  await symlink("nested/night.json", join(root, name));
  process.chdir(join(base, "cwd"));
  const config = loadNightConfig(name);
  assert.equal(config.targets[0]?.repoDir, outside);
  assert.equal(config.targets[0]?.reportsDir, outside);
  const directories = { stateDir: join(root, "managed", "state"), runsDir: join(root, "runs") };
  assert.deepEqual(loadNightDirectories(name), { ...directories, targetLabel: "sample" });
  assert.deepEqual(reportDirectories(name), directories);
});
