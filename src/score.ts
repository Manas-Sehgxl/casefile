import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readCase } from "./case-state.ts";
import type { CaseState } from "./case-state.ts";
import { cleanCheckouts } from "./checkout.ts";
import { missing, readJson, writeJson } from "./durable.ts";
import { checkPath } from "./history-git.ts";
import { loadNightDirectories } from "./night-config.ts";
import { lockNight } from "./night-lock.ts";
import { asRecord } from "./publish-values.ts";
import { caseIdPattern, journalRows } from "./report-cases.ts";
import { writeNightReport } from "./report.ts";
import type { ReportPaths } from "./report-data.ts";
import { checkError, isAncestor, parentOf, prepareScoreCommit, runMaintainerTests, runScoreRepro, scoreReproModule } from "./score-checks.ts";
import type { Check, Commit, ScoreRunner } from "./score-checks.ts";
import { readAnswers } from "./score-answers.ts";
import type { Answer } from "./score-answers.ts";
import { summarizeScore } from "./score-data.ts";
import type { Score, ScoreCase } from "./score-data.ts";

export interface ScoreOptions extends ReportPaths { night: string; answersFile?: string }
type SavedAnswer = Answer | Error | undefined;
type CheckName = "a" | "b" | "crew" | "culprit-parent" | "culprit-ancestor";

function nightCases(nightDir: string): string[] {
  const events = journalRows(join(nightDir, "events.jsonl"));
  if (asRecord(events?.at(-1))?.kind !== "complete") throw new Error("Score requires a completed night.");
  const ids = new Set<string>();
  for (const event of events ?? []) {
    const id = asRecord(event)?.caseId;
    if (id === undefined) continue;
    if (typeof id !== "string" || !caseIdPattern.test(id)) throw new Error("Invalid case id in run journal.");
    ids.add(id);
  }
  return [...ids];
}

function answerFile(path: string, cacheDir: string): unknown {
  checkPath(path);
  const file = realpathSync(path);
  const rel = relative(realpathSync(cacheDir), file);
  if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`)) throw new Error("Keep the answers file outside the Go cache.");
  return JSON.parse(readFileSync(file, "utf8"));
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
  const path = join(runner.root, `${key}-${name}.json`);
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
    return runScoreRepro(at, source, await scoreReproModule({ repoDir, sha: headSha }, source), runner);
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

async function scoreCases(ids: string[], stateDir: string, answers: Map<string, Answer | Error>, runner: ScoreRunner): Promise<ScoreCase[]> {
  const rows: ScoreCase[] = [];
  for (const id of ids) {
    let state: CaseState | undefined;
    try { state = readCase(join(stateDir, "cases", id)); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    rows.push(state ? await scoreCase(id, state, answers.get(id), runner)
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
    const ids = nightCases(nightDir);
    const cacheDir = join(stateDir, "go-cache");
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    const answers = answersFile === undefined ? new Map<string, Answer>() : readAnswers(answerFile(answersFile, cacheDir));
    const root = join(nightDir, ".score-work");
    await cleanCheckouts(root);
    const score = summarizeScore(night, await scoreCases(ids, stateDir, answers, { root, cacheDir, timeoutMs: 300_000 }));
    writeJson(join(nightDir, "score.json"), score);
    writeNightReport(options, score);
    rmSync(root, { recursive: true, force: true });
    return score;
  } finally { release(); }
}

export async function prepareScore(stateDir: string, answersFile: string): Promise<number> {
  checkPath(stateDir);
  const release = lockNight(stateDir);
  try {
    const cacheDir = join(stateDir, "go-cache");
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    const commits = new Map<string, Commit>();
    for (const [id, answer] of readAnswers(answerFile(answersFile, cacheDir))) {
      if (answer instanceof Error) throw new Error(`${id}: ${answer.message}`);
      if (answer.answerable) commits.set(JSON.stringify(answer.commit), answer.commit);
    }
    const root = join(stateDir, ".score-prepare");
    await cleanCheckouts(root);
    for (const commit of commits.values()) await prepareScoreCommit(commit, { root, cacheDir, timeoutMs: 300_000 });
    return commits.size;
  } finally { release(); }
}

function directories(config?: string) {
  try { return loadNightDirectories(config ?? "casefile.config.json"); }
  catch (error) {
    if (config !== undefined || !missing(error)) throw error;
    return { runsDir: resolve("runs"), stateDir: resolve(".casefile") };
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true,
    options: { night: { type: "string" }, answers: { type: "string" }, config: { type: "string" } } });
  const { night, answers } = values;
  if (positionals.length === 1 && positionals[0] === "prepare" && !night && answers) {
    const count = await prepareScore(directories(values.config).stateDir, answers);
    console.log(`Prepared Go dependencies for ${count} maintainer commits.`);
    return;
  }
  if (positionals.length || !night || !/^\d{8}T\d{9}Z$/.test(night)) throw new Error("Usage: npm run score -- --night ID [--answers FILE] [--config FILE]");
  const { runsDir, stateDir } = directories(values.config);
  const score = await scoreNight({ night, nightDir: join(runsDir, night), stateDir, answersFile: values.answers });
  console.log(`Scored ${score.total} cases in ${night}. Wrote score.json and updated the report.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Could not score the night."); process.exitCode = 1; }
}
