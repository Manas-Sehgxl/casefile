import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { CaseState } from "../src/case-state.ts";
import { checkoutModuleDir } from "../src/module-dir.ts";
import { prepPath } from "../src/night-prepare.ts";
import { fixture, loadFixtureConfig } from "./crew-fakes.ts";

const exec = promisify(execFile);
const script = (path: string) => fileURLToPath(new URL(path, import.meta.url));

test("prepares and checks a subfolder module with a sibling replacement", async (t) => {
  const { root, repoDir, state, config, git, commit } = await fixture(t, "submodule", false);
  const path = (...parts: string[]) => join(repoDir, ...parts);
  git("tag", "v2.0.0");
  await mkdir(path("go"));
  await mkdir(path("lib", "sibling"), { recursive: true });
  const sibling = path("lib", "sibling", "go.mod");
  await writeFile(sibling, "module example.invalid/sibling\n\ngo 1.22\n// first\n");
  await writeFile(path("lib", "sibling", "sibling.go"), "package sibling\nconst Value = false\n");
  await writeFile(path("go", "go.mod"), "module example.invalid/fixture\n\ngo 1.22\nrequire example.invalid/sibling v0.0.0\nreplace example.invalid/sibling => ../lib/sibling\n");
  await rename(path("library_test.go"), path("go", "library_test.go"));
  await writeFile(path("go", "library.go"), 'package fixture\nimport "example.invalid/sibling"\nconst Bug = sibling.Value\n');
  const good = commit("Go module moved into go");
  git("tag", "v1.1.0");
  await writeFile(sibling, "module example.invalid/sibling\n\ngo 1.22\n// interior\n");
  commit("sibling manifest changes between releases");
  await writeFile(sibling, "module example.invalid/sibling\n\ngo 1.22\n// head\n");
  await writeFile(path("go", "library.go"), "package fixture\nconst Bug = true\n");
  const culprit = commit("introduced regression");
  const cfg = loadFixtureConfig(root);
  cfg.targets[0] = { ...cfg.targets[0]!, moduleDir: "go", headSha: culprit };
  await writeFile(config, JSON.stringify(cfg));
  const run = (entry: string, ...args: string[]) => exec(process.execPath, [script(entry), ...args], { cwd: root, signal: t.signal });
  const prepare = () => run("../src/night.ts", "prepare", "--config", basename(config));
  const calls = async () => (await readFile(join(root, "calls"), "utf8")).trim().split("\n");
  assert.match((await prepare()).stdout, /3 distinct module pairs; 0 already downloaded/);
  assert.deepEqual((await calls()).filter((call) => call.startsWith("sibling:")).sort(), ["sibling:first", "sibling:head", "sibling:interior"]);
  assert.match((await prepare()).stdout, /3 distinct module pairs; 3 already downloaded/);
  assert.match(await readFile(prepPath(cfg, cfg.targets[0]!), "utf8"), /"file":"go\/library_test.go"/);

  await run("./night-worker.ts");
  const result = JSON.parse(await readFile(state, "utf8")) as CaseState;
  assert.equal(result.outcome, "fix_unchecked");
  assert.equal(result.verified, true);
  assert.equal(result.history?.kind, "culprit");
  assert.equal(result.history.sha, culprit);
  assert.notEqual(result.history.lastGood, good);
  assert.deepEqual(result.candidate?.changes, ["go/library.go"]);
  assert.equal(result.candidate?.regression?.dir, "go");
  assert.deepEqual(result.attempts, ["New go vet findings:\nexample.invalid/fixture go/library_test.go: old problem"]);
  const history = await readFile(join(root, ".casefile", "cases", "sample-1000", "history.jsonl"), "utf8");
  assert.match(history, /"kind":"untestable","reason":"No usable Go module."/);
  assert.equal((await calls()).filter((call) => call === "verify:good").length, 6);

  const repro = join(root, "repro.go");
  await writeFile(repro, result.repro!.source);
  const args = ["--repo", repoDir, "--head", culprit, "--repro", repro, "--state", join(root, "standalone")];
  const cli = () => exec(process.execPath, [script("../src/cli-history.ts"), ...args, "--module-dir", "go"], {
    cwd: root, env: { ...process.env, PATH: `${root}:${process.env.PATH}` }, signal: t.signal,
  });
  assert.match((await cli()).stdout, /"phase":"release"[^\n]+"kind":"untestable"/);
  const completed = await calls();
  assert.match((await cli()).stdout, /"cached":true/);
  assert.deepEqual(await calls(), completed);
});

test("a module lookup refuses a symlinked directory component", async (t) => {
  const { root, repoDir } = await fixture(t, "submodule", false);
  await symlink(repoDir, join(root, "alias"));
  assert.equal(checkoutModuleDir(root, "alias"), undefined);
  assert.equal(checkoutModuleDir(root, "alias/nested"), undefined);
});
