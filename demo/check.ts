import { lstatSync } from "node:fs";
import { relative } from "node:path";
import { readCase } from "../src/case-state.ts";
import { crewGit } from "../src/crew-checkout.ts";
import { missing, readJson } from "../src/durable.ts";
import type { NightConfig } from "../src/night-config.ts";
import { caseDirectory, pathWithin } from "../src/night-paths.ts";
import type { PullRequest } from "../src/publisher.ts";
import { journalRows } from "../src/report-cases.ts";
import type { RunEvent } from "../src/run-log.ts";

const attempt = ["fix", "verify", "gate"];
const common = ["read", "reproduce-1", "challenge-1", "history", ...attempt.map((step) => `${step}-1`)];
const expected = [[...common, ...attempt.map((step) => `${step}-2`), "finish"], [...common, "finish"], ["read"]];

function counts(label: string, actual: string[], wanted: string[]): boolean {
  let pass = true;
  for (const step of new Set([...wanted, ...actual])) {
    const count = actual.filter((name) => name === step).length;
    const ok = count === 1 && wanted.includes(step);
    console.log(`${label} ${step}: ${count}${ok ? "" : " (unexpected)"}`);
    pass &&= ok;
  }
  return pass;
}

function checkCases(config: NightConfig, culprit: string | undefined, events: RunEvent[]): boolean {
  let pass = true;
  for (const [index, wanted] of expected.entries()) {
    const id = `demo-${index + 1}`;
    const dir = caseDirectory(config.stateDir, id);
    const state = readCase(dir);
    pass = counts(id, state?.completions ?? [], wanted) && pass;
    const history = journalRows(dir, "history.jsonl") as { sha: string }[] | undefined;
    if (index < 2) {
      const observed = events.filter((event) => event.caseId === id && event.bisect).map((event) => event.bisect!.sha);
      const durable = (history ?? []).map(({ sha }) => sha);
      const probes = counts(`${id} probe`, durable.map((sha) => sha.slice(0, 12)), [...new Set(observed)].map((sha) => sha.slice(0, 12)));
      pass &&= probes && durable.length > 0 && state?.outcome === "fixed";
    }
    if (index === 0) pass &&= state?.history?.kind === "culprit" && state.history.sha === culprit && state.attempts.length === 1;
    if (index === 1) pass &&= state?.history?.kind === "always_broken" && state.attempts.length === 0;
    if (index === 2) pass &&= state?.outcome === "cannot_tell";
  }
  return pass;
}

function reportWritten(path: string): boolean {
  try { return lstatSync(path).isFile(); }
  catch (error) { if (!missing(error)) throw error; return false; }
}

export async function checkDemo(config: NightConfig, pulls: PullRequest[]): Promise<boolean> {
  const night = readJson<{ id: string; finished?: boolean }>(pathWithin(config.stateDir, "night.json"));
  if (!night?.finished || !/^\d{8}T\d{9}Z$/.test(night.id)) return false;
  const run = pathWithin(config.runsDir, night.id);
  const report = pathWithin(run, "report.html");
  const events = journalRows(run, "events.jsonl") as RunEvent[] | undefined ?? [];
  const target = config.targets[0]!;
  const history = await crewGit(target.repoDir, ["rev-list", "--reverse", target.headSha]);
  console.log("Completion check (expected: once per line)");
  let pass = checkCases(config, history.trim().split("\n")[25], events);
  pass = counts("night", events.filter((event) => event.kind === "complete").map(() => "report"), ["report"]) && pass;
  const unique = new Set(pulls.map(({ branch }) => branch)).size;
  const prPass = pulls.length === 2 && unique === 2 && pulls.every(({ draft, state }) => !draft && state === "open");
  console.log(`Local pull requests: ${pulls.length} (${pulls.length - unique} duplicates)`);
  console.log(`Report: ${relative(process.cwd(), report)}`);
  pass &&= prPass && ["report.html", "report.md", "report-message.txt"].every((name) => reportWritten(pathWithin(run, name)));
  console.log(pass ? "Check passed." : "Check failed.");
  return pass;
}
