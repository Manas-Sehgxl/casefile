import { appendFileSync, readFileSync } from "node:fs";
import { loadNightConfig } from "../src/night-config.ts";
import { pathWithin } from "../src/night-paths.ts";
import { readJson, writeJson } from "../src/durable.ts";
import type { NightState } from "../src/night-state.ts";
import { createPublisher } from "../src/publisher.ts";
import { runNight } from "../src/night.ts";
import { RunLog } from "../src/run-log.ts";

const root = process.cwd();
const config = loadNightConfig("casefile.config.json");
const stop = process.argv[2];
if (stop) {
  const event = RunLog.prototype.event;
  RunLog.prototype.event = function (entry, at) {
    event.call(this, entry, at);
    if (`${entry.step}:${entry.message}`.startsWith(stop)) process.kill(process.pid, "SIGKILL");
  };
}
const mode = readFileSync(pathWithin(root, "mode"), "utf8");
const lateMode = mode.startsWith("late-");
const nightPath = pathWithin(config.stateDir, "night.json");
const epoch = Date.parse("2030-01-02T00:00:00Z");
let clock = epoch + (lateMode ? readJson<NightState>(nightPath)?.runningMs ?? 0 : 0);
const fetcher: typeof fetch = async (input) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith("/components/show")) {
    return Response.json({ component: { key: "fixture" } });
  }
  const remote = JSON.parse(readFileSync(pathWithin(root, "remote.json"), "utf8")) as { sha: string };
  const pushes = readFileSync(pathWithin(root, "calls"), "utf8").split("\n").filter((call) => call === "push").length;
  const lateFail = mode === "late-fail" && pushes === 1 || mode === "late-exhausted";
  const status = mode === "gate-retry" && pushes === 1 || lateFail ? "ERROR" : "OK";
  if (url.pathname.endsWith("/list")) {
    const recheck = lateMode && readJson<NightState>(nightPath)?.recheck;
    if (recheck) appendFileSync(pathWithin(root, "probes"), `${clock - epoch} ${remote.sha}\n`, { flush: true });
    // The exhausted case has two ordinary rejections, then a delayed answer for attempt three.
    const delayed = lateMode && (mode === "late-exhausted" ? pushes === 3 : pushes === 1) && (!recheck || mode === "late-none");
    return Response.json({ pullRequests: delayed || mode === "gate-unavailable" ? [] : [{ key: "2", commit: { sha: remote.sha } }] });
  }
  if (url.pathname.endsWith("/project_status")) return Response.json({ projectStatus: { status, conditions: status === "ERROR" ? [
    { status, metricKey: "new_duplicated_lines_density", actualValue: "5.9", comparator: "GT", errorThreshold: "3" },
  ] : [] } });
  if (url.pathname.endsWith("/component_tree")) return Response.json({ paging: { total: 1 }, components: [
    { key: "fixture:library_test.go", path: "library_test.go", measures: [{ metric: "new_duplicated_lines", period: { value: "31" } }] },
  ] });
  if (url.pathname.endsWith("/duplications/show")) return Response.json({ files: { "1": { key: "fixture:library_test.go" } },
    duplications: [{ blocks: [{ from: 730, size: 31, _ref: "1" }, { from: 700, size: 31, _ref: "1" }] }],
  });
  return Response.json({ total: 0, issues: [] });
};
await runNight(config, { fetch: fetcher, now: () => clock,
  publisher: (target) => ({
    ...createPublisher({ allowedRepos: [target.githubRepo] }),
    async pushFix({ expectedHead }) {
      appendFileSync(pathWithin(root, "calls"), "push\n", { flush: true });
      writeJson(pathWithin(root, "remote.json"), { sha: expectedHead });
    },
  }),
  async sleep(ms) {
    appendFileSync(pathWithin(root, "waits"), `${ms}\n`);
    clock += ms;
    if (mode === "late-priority" && clock === epoch + 15 * 60_000) {
      writeJson(pathWithin(root, "reports", "1001.json"), { number: 1001, title: "Later report", body: "No detail", createdAt: "2026-01-02T00:00:00Z" });
    }
  },
}).catch((error: unknown) => {
  if (mode !== "missing-model-sign-in" || !(error instanceof Error)) throw error;
  console.error(error.message);
  process.exitCode = 1;
});
