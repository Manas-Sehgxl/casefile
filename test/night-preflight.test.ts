import assert from "node:assert/strict";
import { readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { runNight } from "../src/night.ts";
import { preflightNight } from "../src/night-preflight.ts";
import { fixture, loadFixtureConfig } from "./crew-fakes.ts";

const exists: typeof fetch = async (input) => {
  const url = new URL(String(input));
  assert.equal(url.pathname, "/api/components/show");
  assert.equal(url.searchParams.get("component"), "fixture");
  return Response.json({ component: { key: "fixture" } });
};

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
  await writeFile(modeFile, "missing-app");
  await unlink(join(root, "reports", "1000.json"));
  const targets = [config.targets[0]!, { ...config.targets[0]!, name: "other" }];
  await runNight({ ...config, targets, publish: true }, { fetch: exists });
  const messages = ["sample", "other"].map((name) => `${name}: SonarQube has not checked the default branch yet. If the first pull request gets no result, give the SonarQube GitHub app access to this repository.`);
  assert.deepEqual(warn.mock.calls.slice(1).map(({ arguments: args }) => args), messages.map((message) => [message]));
  const [night] = await readdir(config.runsDir);
  const log = await readFile(join(config.runsDir, night!, "night.log"), "utf8");
  for (const message of messages) assert.ok(log.includes(message));
  git("remote", "add", "upstream", "git@github.com:crew/fixture.git");
  await assert.rejects(preflightNight(config, exists), /not the upstream project/);
  git("remote", "set-url", "upstream", "https://github.com/library/original.git");
  git("remote", "add", "origin", "https://github.com/crew/fixture.git");
  await writeFile(modeFile, "upstream");
  await preflightNight(config, exists);
});
