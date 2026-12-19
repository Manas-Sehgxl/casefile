import { appendFileSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { loadNightConfig } from "../src/night-config.ts";
import { pathWithin, resolveNightConfigPath } from "../src/night-paths.ts";
import { writeJson } from "../src/durable.ts";
import { createPublisher } from "../src/publisher.ts";
import { runNight } from "../src/night.ts";
import { RunLog } from "../src/run-log.ts";

const path = resolveNightConfigPath(process.argv[2] ?? "");
const root = dirname(path);
const stop = process.argv[3];
if (stop) {
  const event = RunLog.prototype.event;
  RunLog.prototype.event = function (entry) {
    event.call(this, entry);
    if (`${entry.step}:${entry.message}`.startsWith(stop)) process.kill(process.pid, "SIGKILL");
  };
}
const mode = readFileSync(pathWithin(root, "mode"), "utf8");
const fetcher: typeof fetch = async (input) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith("/components/show")) {
    return Response.json({ component: { key: "fixture" } });
  }
  const remote = JSON.parse(readFileSync(pathWithin(root, "remote.json"), "utf8")) as { sha: string };
  const pushes = readFileSync(pathWithin(root, "calls"), "utf8").split("\n").filter((call) => call === "push").length;
  const status = mode === "gate-retry" && pushes === 1 ? "ERROR" : "OK";
  if (url.pathname.endsWith("/list")) return Response.json({ pullRequests: mode === "gate-unavailable" ? [] : [{ key: "2", commit: { sha: remote.sha } }] });
  if (url.pathname.endsWith("/project_status")) return Response.json({ projectStatus: { status } });
  return Response.json({ total: 0, issues: [] });
};
let clock = Date.parse("2030-01-02T00:00:00Z");
await runNight(loadNightConfig(path), { fetch: fetcher, now: () => clock,
  publisher: (target) => ({
    ...createPublisher({ allowedRepos: [target.githubRepo] }),
    async pushFix({ expectedHead }) {
      appendFileSync(pathWithin(root, "calls"), "push\n", { flush: true });
      writeJson(pathWithin(root, "remote.json"), { sha: expectedHead });
    },
  }),
  async sleep(ms) { appendFileSync(pathWithin(root, "waits"), `${ms}\n`); clock += ms; },
});
