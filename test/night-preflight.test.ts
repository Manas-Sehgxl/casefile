import assert from "node:assert/strict";
import { readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { runNight } from "../src/night.ts";
import { preflightNight } from "../src/night-preflight.ts";
import { configurePrograms } from "../src/programs.ts";
import { fixture, loadFixtureConfig } from "./crew-fakes.ts";

const exists: typeof fetch = async (input) => {
  const url = new URL(String(input));
  assert.equal(url.pathname, "/api/components/show");
  assert.equal(url.searchParams.get("component"), "fixture");
  return Response.json({ component: { key: "fixture" } });
};

const analysisDate = "2026-01-01T00:00:00+0000";
const branchRequest = "https://sonarcloud.io/api/project_branches/list?project=fixture";
const projectRequest = "https://sonarcloud.io/api/components/show?component=fixture";

function sonarFixture(branches: () => Response) {
  const requests: string[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    requests.push(String(input));
    return new URL(String(input)).pathname === "/api/project_branches/list" ? branches() : exists(input);
  };
  return { fetch, requests };
}

function unchecked(names: string): string {
  return `${names}: SonarQube has not checked the default branch yet. If the first pull request gets no result, give the SonarQube GitHub app access to this repository.`;
}

test("preflight rejects missing projects and upstream destinations, but only warns about app checks", async (t) => {
  const { root, git } = await fixture(t, "", false);
  const config = loadFixtureConfig(root);
  const modeFile = join(root, "mode");
  for (const [mode, message] of [
    ["missing-github", /GitHub repository crew\/fixture is not reachable/],
    ["upstream", /must be a fork or mirror/],
    ["missing-sonar", /SonarQube project fixture is missing/],
  ] as const) {
    await writeFile(modeFile, mode);
    const fetch = mode === "missing-sonar" ? async () => new Response(null, { status: 404 }) : exists;
    await assert.rejects(runNight(config, { fetch }), message);
    await assert.rejects(readdir(config.runsDir), { code: "ENOENT" });
  }
  await writeFile(modeFile, "unknown-app");
  const warn = t.mock.method(console, "warn", () => {});
  await preflightNight({ ...config, publish: true }, exists);
  assert.match(String(warn.mock.calls[0]?.arguments[0]), /warning: could not verify the SonarQube GitHub app/);
  await preflightNight(config, exists);
  assert.equal(warn.mock.callCount(), 1);
  git("remote", "add", "upstream", "git@github.com:crew/fixture.git");
  await assert.rejects(preflightNight(config, exists), /not the upstream project/);
  git("remote", "set-url", "upstream", "https://github.com/library/original.git");
  git("remote", "add", "origin", "https://github.com/crew/fixture.git");
  await writeFile(modeFile, "upstream");
  await preflightNight(config, exists);
});

test("preflight falls back to SonarCloud when GitHub has no SonarQube check suite", async (t) => {
  const { root } = await fixture(t, "missing-app", true);
  const config = loadFixtureConfig(root);
  configurePrograms(config.executables, ["git", "gh"]);
  const warn = t.mock.method(console, "warn", () => {});
  for (const [label, branches, warnings] of [
    ["analysed main", () => Response.json({ branches: [{ isMain: true, analysisDate }] }), []],
    ["only a side branch analysed", () => Response.json({ branches: [{ isMain: true }, { isMain: false, analysisDate }] }), [unchecked("sample")]],
    ["failed request", () => new Response(null, { status: 503 }), [unchecked("sample")]],
    ["malformed response", () => Response.json({ branches: [{ isMain: "true", analysisDate }] }), [unchecked("sample")]],
  ] as const) {
    const sonar = sonarFixture(branches);
    warn.mock.resetCalls();
    await preflightNight(config, sonar.fetch);
    assert.deepEqual(sonar.requests, [projectRequest, branchRequest], label);
    assert.deepEqual(warn.mock.calls.map(({ arguments: args }) => args[0]), warnings, label);
  }
});

test("preflight checks a shared repository and project once and logs one warning in config order", async (t) => {
  const { root } = await fixture(t, "missing-app", true);
  const config = loadFixtureConfig(root);
  await unlink(join(root, "reports", "1000.json"));
  const target = config.targets[0]!;
  const targets = [target, { ...target, name: "third" }, { ...target, name: "other" }];
  const sonar = sonarFixture(() => Response.json({ branches: [{ isMain: true }] }));
  const warn = t.mock.method(console, "warn", () => {});
  await runNight({ ...config, targets }, { fetch: sonar.fetch });
  const message = unchecked("sample, third, other");
  assert.deepEqual(warn.mock.calls.map(({ arguments: args }) => args), [[message]]);
  assert.deepEqual(sonar.requests, [projectRequest, branchRequest]);
  assert.equal(await readFile(join(root, "calls"), "utf8"), "preflight-repo\npreflight-suites\n");
  const [night] = await readdir(config.runsDir);
  const log = await readFile(join(config.runsDir, night!, "night.log"), "utf8");
  assert.equal(log.split(message).length, 2);
});

test("preflight still rejects an upstream remote on a second checkout of the same repository", async (t) => {
  const { root } = await fixture(t, "missing-app", true);
  const second = await fixture(t, "", false);
  const config = loadFixtureConfig(root);
  configurePrograms(config.executables, ["git", "gh"]);
  second.git("remote", "add", "upstream", "git@github.com:crew/fixture.git");
  const target = config.targets[0]!;
  const targets = [target, { ...target, repoDir: second.repoDir, name: "other" }];
  await assert.rejects(preflightNight({ ...config, targets }, exists), /^Error: other: GitHub repository crew\/fixture must be a fork or mirror, not the upstream project\.$/);
});
