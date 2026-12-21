import { realpathSync, statSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import { checkTestPath } from "./score-checks.ts";
import type { Commit } from "./score-checks.ts";
import { checkPath } from "./history-git.ts";
import { asRecord, oneLine } from "./publish-values.ts";
import { caseIdPattern, isSha } from "./report-cases.ts";

export function resolveAnswersFile(path: string, cacheDir: string): string {
  checkPath(path);
  const file = realpathSync.native(path);
  checkPath(file);
  if (!file.endsWith(".json") || !statSync(file).isFile()) throw new Error("Expected a regular .json answers file.");
  if (file.startsWith(cacheDir + sep)) throw new Error("Keep the answers file outside the Go cache.");
  return file;
}

export type Answer = { answerable: false } | { answerable: true; commit: Commit; files: string[]; note?: string };

function parseAnswer(row: Record<string, unknown>): Answer {
  if (row.answerable === false) return { answerable: false };
  const { repoDir, fixSha, testFiles, note } = row;
  if (row.answerable !== true || typeof repoDir !== "string" || !isAbsolute(repoDir) || !isSha(fixSha) || !Array.isArray(testFiles)) {
    throw new Error("Expected an answerability flag and, for an answerable case, an absolute local repository path, full SHA and test files.");
  }
  checkPath(repoDir);
  const files = testFiles.map((item: unknown) => {
    if (typeof item !== "string") throw new Error("Expected a Go test file path.");
    checkTestPath(item);
    return item;
  });
  if (note !== undefined && typeof note !== "string") throw new Error("Expected a text answer note.");
  return { answerable: true, commit: { repoDir, sha: fixSha }, files: [...new Set(files)], note: note && oneLine(note) };
}

export function readAnswers(value: unknown): Map<string, Answer | Error> {
  if (!Array.isArray(value)) throw new Error("Expected an array of score answers.");
  const answers = new Map<string, Answer | Error>();
  for (const entry of value) {
    const row = asRecord(entry);
    if (!row || typeof row.case !== "string" || !caseIdPattern.test(row.case)) throw new Error("Invalid case id in score answers.");
    if (answers.has(row.case)) answers.set(row.case, new Error("Duplicate answers for this case."));
    else {
      try { answers.set(row.case, parseAnswer(row)); }
      catch (error) { if (!(error instanceof Error)) throw error; answers.set(row.case, error); }
    }
  }
  return answers;
}
