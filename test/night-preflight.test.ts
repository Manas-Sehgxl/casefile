import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { loadNightConfig } from "../src/night-config.ts";
import { runNight } from "../src/night.ts";
import { preflightNight } from "../src/night-preflight.ts";
import { fixture } from "./crew-fakes.ts";

const exists: typeof fetch = async (input) => {
  const url = new URL(String(input));
  assert.equal(url.pathname, "/api/components/show");
  assert.equal(url.searchParams.get("component"), "fixture");
  return Response.json({ component: { key: "fixture" } });
};

test("preflight stops before creating a night and warns only on inconclusive app evidence", async (t) => {
  const { root, config: path, git } = await fixture(t, "", false);
  const config = loadNightConfig(path);
  const modeFile = join(root, "mode");
  for (const [mode, message] of [
    ["missing-github", /GitHub repository crew\/fixture is not reachable/],
    ["upstream", /must be a fork or mirror/],
    ["missing-sonar", /SonarQube project fixture is missing/],
    ["missing-app", /no SonarQube GitHub app check suite/],
  ] as const) {
    await writeFile(modeFile, mode);
    const fetch = mode === "missing-sonar" ? async () => new Response(null, { status: 404 }) : exists;
    await assert.rejects(runNight({ ...config, publish: mode === "missing-app" }, { fetch }), message);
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
