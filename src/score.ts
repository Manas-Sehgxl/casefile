import { createHash } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readCase } from "./case-state.ts";
import type { CaseState } from "./case-state.ts";
import { cleanCheckouts } from "./checkout.ts";
import { readJson, writeJson } from "./durable.ts";
import { checkPath } from "./history-git.ts";
import { loadTargetModuleDirs, reportDirectories } from "./night-config.ts";
import { readModuleDir } from "./module-dir.ts";
import { lockNight } from "./night-lock.ts";
import { caseDirectory, caseIdPattern, pathWithin } from "./night-paths.ts";
import { asRecord } from "./publish-values.ts";
import { journalRows } from "./report-cases.ts";
import { writeNightReport } from "./report.ts";
import type { ReportPaths } from "./report-data.ts";
import { checkError, isAncestor, parentOf, prepareScoreCommit, runMaintainerTests, runScoreRepro, scoreReproModule } from "./score-checks.ts";
import type { Check, Commit, ScoreRunner } from "./score-checks.ts";
import { readAnswers } from "./score-answers.ts";
import { writeMaintainerFixes } from "./report-patch-store.ts";
import { preparedCommitKey, readScoreAnswerBytes, requireScoreCache, stampScoreCache } from "./score-cache.ts";
import type { PreparedCommit } from "./score-cache.ts";
import { verifyScoreSeal } from "./score-seal.ts";
import { resolveSealJsonName } from "./seal-data.ts";
import type { Answer } from "./score-answers.ts";
import { summarizeScore } from "./score-data.ts";
import type { Score, ScoreCase } from "./score-data.ts";

export interface ScoreOptions extends ReportPaths {
  night: string; answersFile?: string; sealedFile?: string; configFile?: string;
}
type SavedAnswer = Answer | Error | undefined;
type CheckName = "a" | "b" | "crew" | "culprit-parent" | "culprit-ancestor";

function nightCases(nightDir: string): { ids: string[]; firstEventAt: unknown } {
  const events = journalRows(nightDir, "events.jsonl");
  if (asRecord(events?.at(-1))?.kind !== "complete") throw new Error("Score requires a completed night.");
  const ids = new Set<string>();
  for (const event of events ?? []) {
    const id = asRecord(event)?.caseId;
    if (id === undefined) continue;
    if (typeof id !== "string" || caseIdPattern.exec(id)?.[0] !== id) throw new Error("Invalid case id in run journal.");
    ids.add(id);
  }
  return { ids: [...ids], firstEventAt: asRecord(events?.[0])?.at };
}

function candidate(state: CaseState): Commit | undefined {
  if (!state.candidate) return;
  const { dir: repoDir, sha } = state.candidate;
  return { repoDir, sha };
}

function verified(state: CaseState): boolean {
  return state.verified === true || (state.verified === undefined &&
    (state.outcome === "fixed" || state.outcome === "fix_unchecked" || state.outcome === "gate_unavailable"));
}

async function savedCheck<T>(key: string, runner: ScoreRunner, name: CheckName, run: () => Promise<T>): Promise<T | Check> {
  const path = pathWithin(runner.root, `${key}-${name}.json`);
  const existing = readJson<T | Check>(path);
  if (existing !== undefined) return existing;
  const result = await run().catch(checkError);
  writeJson(path, result);
  return result;
}

function repro(state: CaseState, runner: ScoreRunner) {
  return async (at: Commit): Promise<Check> => {
    const source = state.repro?.source;
    if (typeof source !== "string" || !source || source.length > 32_000) throw new Error("No usable saved crew reproduction.");
    const { repoDir, headSha } = state.target;
    return runScoreRepro(at, source, await scoreReproModule({ repoDir, sha: headSha }, source, runner.moduleDir), runner);
  };
}

async function checkCulprit(state: CaseState, fix: Commit | undefined, key: string, runner: ScoreRunner): Promise<ScoreCase["culprit"]> {
  if (state.history?.kind !== "culprit") return;
  const { sha } = state.history;
  const evidence: NonNullable<ScoreCase["culprit"]> = { sha };
  const ancestry = fix && await savedCheck(key, runner, "culprit-ancestor", () => isAncestor(fix, sha));
  if (typeof ancestry === "boolean") evidence.ancestor = ancestry;
  else evidence.ancestorReason = ancestry?.reason ?? "No crew fix to check.";
  const result = await savedCheck(key, runner, "culprit-parent", async () => {
    const commit = { sha, repoDir: state.target.repoDir };
    const parent = await parentOf(commit);
    if (!parent) throw new Error("The named culprit has no parent.");
    return { parent, check: await repro(state, runner)({ ...commit, sha: parent }).catch(checkError) };
  });
  if ("parent" in result) {
    evidence.parent = result.parent;
    evidence.reproduction = result.check;
  } else evidence.reproduction = result;
  return evidence;
}

function resultOf(a: Check, b: Check, crew: Check): Pick<ScoreCase, "result" | "reason" | "note"> {
  if (a.kind === "fail") {
    const missing = [["B", b], ["Crew fix", crew]] as const;
    const note = missing.flatMap(([label, check]) => check.kind === "cannot compare" ? [`${label}: ${check.reason ?? "Not available."}`] : []).join("; ");
    if (b.kind === "fail") return { result: "wrong", reason: "Both cross-checks failed (A and B).", note: note || undefined };
    return { result: crew.kind === "pass" ? "fixes the report, differs from the maintainers" : "wrong", note: note || undefined };
  }
  if (a.kind === "cannot compare") return { result: "cannot compare", reason: `A: ${a.reason}` };
  if (b.kind === "cannot compare") return { result: "cannot compare", reason: `B: ${b.reason}` };
  if (a.kind === "pass" && b.kind === "pass") return { result: "matches" };
  return { result: "wrong" };
}

async function scoreCase(id: string, state: CaseState, answer: SavedAnswer, runner: ScoreRunner): Promise<ScoreCase> {
  const key = createHash("sha256").update(JSON.stringify([1, id, state, answer instanceof Error ? answer.message : answer,
    runner.cacheDir, runner.timeoutMs])).digest("hex");
  const base = { case: id, hint: state.report?.hint === true, outcome: state.outcome };
  const fix = verified(state) ? candidate(state) : undefined;
  const culprit = await checkCulprit(state, fix, key, runner);
  const row = { ...base, culprit };
  if (!answer || answer instanceof Error) return { ...row, result: "cannot compare", reason: answer?.message ?? "No answer supplied." };
  if (!answer.answerable) {
    if (!state.outcome || state.outcome === "error") return { ...row, result: "cannot compare", reason: "The crew did not reach a decision." };
    return { ...row, result: state.outcome === "cannot_tell" ? "right to decline" : "should have declined" };
  }
  const b = await savedCheck(key, runner, "b", () => repro(state, runner)(answer.commit));
  if (!fix) return { ...row, b, result: "no fix", note: answer.note, reason: state.outcome === "error" ? "A crew error stopped work." : undefined };
  const a = await savedCheck(key, runner, "a", () => runMaintainerTests(answer.commit, answer.files, fix, runner));
  const crewReproOnFix = await savedCheck(key, runner, "crew", () => repro(state, runner)(fix));
  const compared = resultOf(a, b, crewReproOnFix);
  const note = [answer.note, compared.note].filter(Boolean).join("; ") || undefined;
  return { ...row, ...compared, note, a, b, crewReproOnFix };
}

function readScoreCase(stateDir: string, id: string): CaseState | undefined {
  try { return readCase(caseDirectory(stateDir, id)); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }
}

function maintainerPatches(states: ReadonlyMap<string, CaseState | undefined>, answers: ReadonlyMap<string, Answer | Error>) {
  const rows: { case: string; repoDir: string; sha: string }[] = [];
  for (const [id, state] of states) {
    const answer = answers.get(id);
    const fix = state && verified(state) ? candidate(state) : undefined;
    if (fix && answer && !(answer instanceof Error) && answer.answerable) {
      rows.push({ case: id, repoDir: answer.commit.repoDir, sha: answer.commit.sha });
    }
  }
  return rows;
}

function requiredCommits(states: ReadonlyMap<string, CaseState | undefined>, answers: ReadonlyMap<string, Answer | Error>): PreparedCommit[] {
  const commits: PreparedCommit[] = [];
  for (const [id, state] of states) {
    const answer = answers.get(id);
    if (state && answer && !(answer instanceof Error) && answer.answerable) {
      commits.push({ ...answer.commit, moduleDir: readModuleDir(state.target?.moduleDir) });
    }
  }
  return commits;
}

async function scoreCases(states: ReadonlyMap<string, CaseState | undefined>, answers: ReadonlyMap<string, Answer | Error>, runner: ScoreRunner): Promise<ScoreCase[]> {
  const rows: ScoreCase[] = [];
  for (const [id, state] of states) {
    rows.push(state ? await scoreCase(id, state, answers.get(id), { ...runner, moduleDir: state.target?.moduleDir })
      : { case: id, hint: false, result: "cannot compare", reason: "Missing or invalid saved case." });
  }
  return rows;
}

export async function scoreNight(options: ScoreOptions): Promise<Score> {
  const { night, nightDir, stateDir, answersFile } = options;
  checkPath(nightDir);
  checkPath(stateDir);
  if (!/^\d{8}T\d{9}Z$/.test(night)) throw new Error("Invalid night id.");
  const release = lockNight(stateDir);
  try {
    const { ids, firstEventAt } = nightCases(nightDir);
    const cacheDir = pathWithin(stateDir, "go-cache");
    const verified = options.sealedFile === undefined ? undefined : verifyScoreSeal({
      sealedFile: options.sealedFile, configFile: options.configFile, answersFile, cacheDir, ids, firstEventAt,
    });
    const content = answersFile === undefined ? undefined : readScoreAnswerBytes(answersFile, cacheDir);
    const answers = verified?.answers ?? (content ? readAnswers(JSON.parse(content.toString("utf8"))) : new Map<string, Answer>());
    const states = new Map(ids.map((id) => [id, readScoreCase(stateDir, id)]));
    if (content) requireScoreCache(cacheDir, content, requiredCommits(states, answers), options.configFile);
    if (verified && !verified.sealed.beforeFirstEvent) console.warn("Warning: sealedAt is not earlier than the night's first event (or its time is missing).");
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    const root = pathWithin(nightDir, ".score-work");
    await cleanCheckouts(root);
    const score = summarizeScore(night, await scoreCases(states, answers, { root, cacheDir, timeoutMs: 300_000 }), verified?.sealed);
    writeMaintainerFixes(pathWithin(nightDir, "maintainer-fixes.json"), maintainerPatches(states, answers));
    if (verified) writeJson(pathWithin(nightDir, "revealed-key.json"), verified.revealed);
    writeJson(pathWithin(nightDir, "score.json"), score);
    writeNightReport(options, score);
    rmSync(root, { recursive: true, force: true });
    return score;
  } finally { release(); }
}

export async function prepareScore(stateDir: string, answersFile: string, moduleDirs?: ReadonlyMap<string, string>): Promise<number> {
  checkPath(stateDir);
  const release = lockNight(stateDir);
  try {
    const cacheDir = pathWithin(stateDir, "go-cache");
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    const content = readScoreAnswerBytes(answersFile, cacheDir);
    const commits = new Map<string, PreparedCommit>();
    for (const [id, answer] of readAnswers(JSON.parse(content.toString("utf8")))) {
      if (answer instanceof Error) throw new Error(`${id}: ${answer.message}`);
      if (!answer.answerable) continue;
      const target = readCase(caseDirectory(stateDir, id))?.target;
      const moduleDir = readModuleDir(target ? target.moduleDir : moduleDirs?.get(id.slice(0, id.lastIndexOf("-"))));
      const commit = { ...answer.commit, moduleDir };
      commits.set(preparedCommitKey(commit), commit);
    }
    const root = pathWithin(stateDir, ".score-prepare");
    await cleanCheckouts(root);
    for (const { moduleDir, ...commit } of commits.values()) await prepareScoreCommit(commit, { root, cacheDir, timeoutMs: 300_000, moduleDir });
    stampScoreCache(cacheDir, content, commits);
    return commits.size;
  } finally { release(); }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true,
    options: { night: { type: "string" }, config: { type: "string" }, sealed: { type: "string" } } });
  const { night } = values;
  const answers = process.env.CASEFILE_ANSWERS;
  if (positionals.length === 1 && positionals[0] === "prepare" && !night && values.sealed === undefined) {
    if (answers === undefined) throw new Error("Set CASEFILE_ANSWERS before running score prepare.");
    const count = await prepareScore(reportDirectories(values.config).stateDir, answers, loadTargetModuleDirs(values.config));
    console.log(`Prepared Go dependencies for ${count} maintainer commits.`);
    return;
  }
  if (positionals.length || !night || !/^\d{8}T\d{9}Z$/.test(night)) throw new Error("Usage: npm run score -- --night ID [--config FILE] [--sealed NAME.json]");
  const sealedFile = values.sealed === undefined ? undefined : resolveSealJsonName(values.sealed, "--sealed");
  const { runsDir, stateDir } = reportDirectories(values.config);
  const score = await scoreNight({ night, nightDir: pathWithin(runsDir, night), stateDir, answersFile: answers,
    sealedFile, configFile: values.config });
  console.log(`Scored ${score.total} cases in ${night}. Wrote score.json and updated the report.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Could not score the night."); process.exitCode = 1; }
}
