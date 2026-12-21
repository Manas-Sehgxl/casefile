import { createHash } from "node:crypto";
import { readBytes, readJson, writeJson } from "./durable.ts";
import { pathWithin } from "./night-paths.ts";
import { asRecord } from "./publish-values.ts";
import { resolveAnswersFile } from "./score-answers.ts";
import type { Commit } from "./score-checks.ts";

const stampFile = "score-prepared.json";

export type PreparedCommit = Commit & { moduleDir: string };

export function readScoreAnswerBytes(answersFile: string, cacheDir: string): Buffer {
  return readBytes(resolveAnswersFile(answersFile, cacheDir));
}

export function preparedCommitKey({ repoDir, sha, moduleDir }: PreparedCommit): string {
  return JSON.stringify([repoDir, sha, moduleDir]);
}

function digest(answers: Buffer): string {
  return createHash("sha256").update(answers).digest("hex");
}

function comparePreparedKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function stampScoreCache(cacheDir: string, answers: Buffer, commits: ReadonlyMap<string, PreparedCommit>): void {
  writeJson(pathWithin(cacheDir, stampFile), {
    answersSha256: digest(answers), commits: [...commits.keys()].sort(comparePreparedKeys).map((key) => commits.get(key)!),
  });
}

function readStamp(cacheDir: string): Record<string, unknown> | undefined {
  try { return asRecord(readJson<unknown>(pathWithin(cacheDir, stampFile))); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }
}

function covers(stamp: Record<string, unknown> | undefined, answers: Buffer, required: readonly PreparedCommit[]): boolean {
  if (stamp?.answersSha256 !== digest(answers) || !Array.isArray(stamp.commits)) return false;
  const keys = new Set<string>();
  for (const entry of stamp.commits as unknown[]) {
    const { repoDir, sha, moduleDir } = asRecord(entry) ?? {};
    if (typeof repoDir !== "string" || typeof sha !== "string" || typeof moduleDir !== "string") return false;
    keys.add(preparedCommitKey({ repoDir, sha, moduleDir }));
  }
  return required.every((commit) => keys.has(preparedCommitKey(commit)));
}

export function requireScoreCache(cacheDir: string, answers: Buffer, required: readonly PreparedCommit[], configFile = "casefile.config.json"): void {
  if (covers(readStamp(cacheDir), answers, required)) return;
  const file = /^[A-Za-z0-9._-]+\.json$/.exec(configFile)?.[0] === configFile ? configFile : "<file>";
  throw new Error(`The Go module cache for this state folder was not prepared for these answers. Run: npm run score -- prepare --config ${file} (needs network), then score again.`);
}
