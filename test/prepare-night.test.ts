import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { fixture, loadFixtureConfig } from "./crew-fakes.ts";

const exec = promisify(execFile);
const night = fileURLToPath(new URL("../src/night.ts", import.meta.url));

test("prepares distinct release and recent first-parent pairs and retries only unsuccessful downloads", async (t) => {
  const { root, config, commit, git, repoDir } = await fixture(t, "dry", false);
  const module = (id: string) => writeFile(join(repoDir, "go.mod"), `module example.invalid/fixture\n\ngo 1.22\n// ${id}\n`);
  git("switch", "-qc", "unmerged");
  await module("unmerged");
  commit("unreachable tag");
  git("tag", "v99.0.0");
  git("switch", "-q", "main");
  await module("failure");
  commit("old tagged failure");
  git("tag", "v1.1.0");
  await module("outside");
  commit("before the newest twelve releases");
  await module("shared");
  for (let i = 0; i < 12; i++) {
    if (i === 6) {
      await module("interior");
      commit("untagged change in range");
      await module("shared");
      await writeFile(join(repoDir, "go.sum"), "sum1\n");
    }
    if ([0, 6, 11].includes(i)) {
      await writeFile(join(repoDir, "other"), `${i}\n`);
      commit(`release ${i}`);
    }
    git("tag", `v2.${i}.0`);
  }
  await writeFile(join(repoDir, "go.sum"), "sum2\n");
  const headSha = commit("head changes go.sum only");
  const cfg = loadFixtureConfig(root);
  cfg.targets[0]!.headSha = headSha;
  await writeFile(config, JSON.stringify(cfg));
  const prepare = () => exec(process.execPath, [night, "prepare", "--config", basename(config)], { cwd: root, signal: t.signal });
  const { stdout } = await prepare();
  assert.match(stdout, /6 distinct module pairs; 0 already downloaded/);
  assert.match(stdout, /module pair \d\/6 \[[^\]]+\]: failed/);
  const calls = join(root, "calls");
  const first = (await readFile(calls, "utf8")).trim().split("\n");
  assert.deepEqual(first.filter((row) => row.startsWith("download:")).sort(), [
    "download:failure:-", "download:head:-", "download:interior:-", "download:shared:-", "download:shared:sum1", "download:shared:sum2",
  ]);
  assert.deepEqual(JSON.parse(await readFile(join(cfg.stateDir, "prepared", `sample-${headSha}.json`), "utf8")), {
    vet: [{ pkg: "example.invalid/fixture", file: "library_test.go", message: "old problem", count: 1 }], failures: [],
  });
  await appendFile(join(cfg.stateDir, "go-cache", "downloads.jsonl"), '{"pair":');
  assert.match((await prepare()).stdout, /6 distinct module pairs; 5 already downloaded/);
  assert.deepEqual((await readFile(calls, "utf8")).trim().split("\n").slice(first.length), ["download:failure:-"]);
});

test("prepares the remaining libraries after a vet build failure and exits unsuccessfully", async (t) => {
  const { root, config, commit, repoDir } = await fixture(t, "dry", false);
  const cfg = loadFixtureConfig(root);
  const healthy = cfg.targets[0]!;
  await appendFile(join(repoDir, "library.go"), "// broken vet build\n");
  const headSha = commit("broken vet build");
  cfg.targets = [{ ...healthy, name: "kong", headSha }, healthy];
  await writeFile(config, JSON.stringify(cfg));

  await assert.rejects(exec(process.execPath, [night, "prepare", "--config", basename(config)], { cwd: root, signal: t.signal }), {
    code: 1, stdout: /sample: offline baseline stored\./,
    stderr: /Could not prepare 1 target\(s\):\nkong: go vet did not complete with usable output: \.\/library\.go:3:1: undefined: missing/,
  });
  const prepared = join(cfg.stateDir, "prepared");
  assert.match(await readFile(join(prepared, `sample-${healthy.headSha}.json`), "utf8"), /"vet"/);
  await assert.rejects(readFile(join(prepared, `kong-${headSha}.json`)), { code: "ENOENT" });
});
