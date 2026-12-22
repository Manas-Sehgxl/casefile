import { readCase } from "./case-state.ts";
import { reportsFor } from "./night-config.ts";
import type { NightConfig } from "./night-config.ts";
import { caseDirectory } from "./night-paths.ts";
import type { Job, NightState } from "./night-state.ts";
import type { RunLog } from "./run-log.ts";

const recheckInterval = 15 * 60_000;

function nextReport(config: NightConfig, log: RunLog): Job | undefined {
  const jobs = config.targets.flatMap((target) => reportsFor(target, () => log.event({ step: "night", activity: "work",
    message: `${target.name}: skipped an invalid report file.`,
  })).map((report) => ({ id: `${target.name}-${report.number}`, target, report })));
  jobs.sort((a, b) => Date.parse(a.report.createdAt) - Date.parse(b.report.createdAt) || a.report.number - b.report.number || a.id.localeCompare(b.id));
  const job = jobs.find(({ id }) => !readCase(caseDirectory(config.stateDir, id))?.outcome);
  if (job) return { ...job, model: config.caseModels?.[job.id] ?? config.model };
}

function nextGateRecheck(config: NightConfig, state: NightState, log: RunLog, now: number): Job | undefined {
  for (const [id, finishedAt] of log.unavailable) {
    if (now - Math.max(finishedAt, state.lastRecheck?.[id] ?? -Infinity) < recheckInterval) continue;
    const saved = readCase(caseDirectory(config.stateDir, id));
    if (saved?.outcome !== "gate_unavailable" || !saved.pr || !saved.verified || !saved.candidate) continue;
    state.recheck = { at: now, attempt: saved.fixAttempt };
    (state.lastRecheck ??= {})[id] = now;
    return { id, target: saved.target, report: saved.report, model: saved.model };
  }
}

export function selectJob(config: NightConfig, state: NightState, log: RunLog, remaining: () => number, now: () => number): Job | undefined {
  if (state.active) return state.active;
  const fresh = nextReport(config, log);
  if (fresh) return fresh;
  const retry = state.retries?.shift();
  state.retrying = retry ? true : undefined;
  if (retry) return retry;
  if (config.publish && remaining() > 0) return nextGateRecheck(config, state, log, now());
}
