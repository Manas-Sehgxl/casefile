import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { loadNightConfig, loadNightDirectories, loadTargetModuleDirs, reportDirectories } from "../src/night-config.ts";
import { caseDirectory, confinedDirectory, pathWithin } from "../src/night-paths.ts";

async function setup(t: TestContext) {
  const temp = await mkdtemp(join(tmpdir(), "casefile-config-test-"));
  const cwd = process.cwd();
  t.after(async () => { process.chdir(cwd); await rm(temp, { recursive: true, force: true }); });
  const base = await realpath(temp);
  process.chdir(base);
  const root = join(base, "config");
  const outside = join(base, "outside");
  await Promise.all([mkdir(root), mkdir(outside)]);
  const path = join(root, "night.json");
  const write = (directories: Record<string, unknown>) => writeFile(path, JSON.stringify({
    targets: [{ name: "sample", repoDir: "../outside", reportsDir: "../outside", githubRepo: "crew/sample",
      sonarProjectKey: "sample", headSha: "a".repeat(40) }], publish: false, ...directories,
  }));
  return { base, root, outside, path, write };
}

test("night validates module directories without inspecting the live checkout", async (t) => {
  const { write, path, outside } = await setup(t);
  const target = { name: "sample", repoDir: outside, reportsDir: outside, githubRepo: "crew/sample", sonarProjectKey: "sample", headSha: "a".repeat(40) };
  await write({ targets: [target] });
  const [root] = loadNightConfig(path).targets;
  await write({ targets: [{ ...target, moduleDir: "." }] });
  assert.deepEqual(loadNightConfig(path).targets, [root]);
  await write({ targets: [{ ...target, moduleDir: "go/library-v2" }] });
  assert.equal(loadNightConfig(path).targets[0]?.moduleDir, "go/library-v2");
  for (const moduleDir of [null, 42, "", "/go", "../go", "go/..", ".git/go", "go/.hidden", "go/./lib", "C:/go", "go\\lib", "go//lib", "go/", "go\n"]) {
    await write({ targets: [{ ...target, moduleDir }] });
    assert.throws(() => loadNightConfig(path), /Invalid moduleDir/);
  }
});

test("night validates explicitly selected routes and case ids", async (t) => {
  const { write, path } = await setup(t);
  const model = { provider: "google", model: "gemini-4-neon" };
  await write({ model, caseModels: { "sample-1": model } });
  assert.deepEqual(loadNightConfig(path).caseModels, { "sample-1": model });
  for (const invalid of [null, [], { ...model, model: "hello world" }, { ...model, model: "x".repeat(81) },
    { ...model, provider: "--help" }, { ...model, provider: "../google" }, { ...model, model: "neon\n" }, { ...model, extra: true }]) {
    await write({ model: invalid });
    assert.throws(() => loadNightConfig(path), /short plain names/);
    await write({ caseModels: { "sample-1": invalid } });
    assert.throws(() => loadNightConfig(path), /short plain names/);
  }
  await write({ caseModels: { "../sample-1": model } });
  assert.throws(() => loadNightConfig(path), /Invalid case id/);
});

function bothReject(path: string, reason: RegExp): void {
  assert.throws(() => loadNightConfig(path), reason);
  assert.throws(() => loadNightDirectories(path), reason);
}

function configFileReject(path: string, reason: RegExp): void {
  bothReject(path, reason);
  assert.throws(() => loadTargetModuleDirs(path), reason);
  assert.throws(() => reportDirectories(path), reason);
}

test("night config refuses files outside the working directory, including through a symlink", async (t) => {
  const { root, outside, write } = await setup(t);
  await write({});
  const path = join(outside, "night.json");
  await writeFile(path, "{}");
  const link = join(root, "linked.json");
  await symlink(path, link);
  await symlink(path, join(root, "casefile.config.json"));
  process.chdir(root);
  const reason = /must stay inside the current working directory/;
  for (const input of [path, "../outside/night.json", "../outside/missing.json", link]) {
    configFileReject(input, reason);
  }
  assert.throws(() => loadTargetModuleDirs(), reason);
  assert.throws(() => reportDirectories(), reason);
});

test("optional config loaders fall back only when the default is absent", async (t) => {
  const { base, root, path, write } = await setup(t);
  const defaultPath = join(base, "casefile.config.json");
  assert.deepEqual(loadTargetModuleDirs(), new Map());
  assert.deepEqual(reportDirectories(), { stateDir: join(base, ".casefile"), runsDir: join(base, "runs") });
  assert.throws(() => loadTargetModuleDirs(path), { code: "ENOENT" });
  assert.throws(() => reportDirectories(path), { code: "ENOENT" });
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
  process.chdir(root);
  bothReject(path, /must stay inside the current working directory/);
  assert.throws(() => confinedDirectory(root, path), /must stay inside the config directory/);
  assert.throws(() => pathWithin(root, "..", "night-other", "x.json"), /Invalid path component/);
});

test("night config refuses state or runs outside its own directory", async (t) => {
  const { outside, path, write } = await setup(t);
  await write({ stateDir: "../outside/missing" });
  bothReject(path, /must stay inside the config directory/);
  await write({ runsDir: outside });
  bothReject(path, /must stay inside the config directory/);
});

test("night config and derived case paths refuse links leading outside", async (t) => {
  const { root, outside, path, write } = await setup(t);
  await symlink(outside, join(root, "escape"));
  await write({ runsDir: "escape/not-created" });
  bothReject(path, /must stay inside the config directory/);
  await write({ stateDir: "escape" });
  bothReject(path, /must stay inside the config directory/);
  await write({ stateDir: "state" });
  const { stateDir } = loadNightConfig(path);
  await mkdir(stateDir);
  await symlink(outside, join(stateDir, "cases"));
  assert.throws(() => caseDirectory(stateDir, "sample-1"), /symbolic link/);
  assert.throws(() => caseDirectory(stateDir, "../sample-1"), /Invalid case id/);
});

test("night config requires a regular .json file", async (t) => {
  const { path, root } = await setup(t);
  await mkdir(path);
  configFileReject(path, /regular \.json config file/);
  const text = join(root, "night.txt");
  await writeFile(text, "{}");
  configFileReject(text, /regular \.json config file/);
  configFileReject("night\n.json", /Invalid filesystem path/);
});

test("night config uses the real config directory and accepts existing external target roots", async (t) => {
  const { base, root, outside, path, write } = await setup(t);
  await write({ stateDir: "alias/state" });
  await mkdir(join(root, "managed"));
  await symlink(join(root, "managed"), join(root, "alias"));
  const link = join(base, "night.json");
  await symlink(path, link);
  const config = loadNightConfig(link);
  assert.equal(config.targets[0]?.repoDir, outside);
  assert.equal(config.targets[0]?.reportsDir, outside);
  assert.deepEqual(loadNightDirectories(link), { stateDir: join(root, "managed", "state"), runsDir: join(root, "runs") });
});
