import { crewGitSync } from "./crew-checkout.ts";
import { checkPath } from "./history-git.ts";
import { asRecord } from "./publish-values.ts";
import { isSha, safeText } from "./report-cases.ts";

export interface PatchLine { kind: "add" | "del" | "ctx"; text: string }
export interface PatchHunk { header: string; lines: PatchLine[] }
export interface PatchFile { path: string; hunks: PatchHunk[] }
export interface ReportPatch {
  sha: string;
  files: PatchFile[];
  hiddenHunks: number;
  added: number;
  removed: number;
  omittedLines: number;
}
export interface MaintainerPatch extends Omit<ReportPatch, "sha"> { sha: string }
export type MaintainerFixes = Record<string, MaintainerPatch>;

const outputLimit = 1_000_000;
const lineLimit = 240;
const patchTimeoutMs = 10_000;
const lineKind = new Set(["add", "del", "ctx"]);

function clean(value: string): string { return safeText(value).slice(0, 2_000); }

interface CommentState { block: boolean; raw: boolean }

function literalEnd(text: string, start: number, quote: string): number {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") { index++; continue; }
    if (text[index] === quote) return index + 1;
  }
  return text.length;
}

interface ScanResult { next: number; code: boolean; unfinished?: boolean; lineComment?: boolean }

function scanRaw(text: string, index: number, state: CommentState): ScanResult {
  const end = text.indexOf("`", index);
  if (end < 0) return { next: text.length, code: true, unfinished: true };
  state.raw = false;
  return { next: end + 1, code: true };
}

function scanBlock(text: string, index: number, state: CommentState): ScanResult {
  const end = text.indexOf("*/", index);
  if (end < 0) return { next: text.length, code: false, unfinished: true };
  state.block = false;
  return { next: end + 2, code: false };
}

function scanCode(text: string, index: number, state: CommentState): ScanResult {
  const current = text[index]!;
  if (/\s/u.test(current)) return { next: index + 1, code: false };
  if (text.startsWith("//", index)) return { next: text.length, code: false, lineComment: true };
  if (text.startsWith("/*", index)) { state.block = true; return { next: index + 2, code: false }; }
  if (current === "`") { state.raw = true; return { next: index + 1, code: true }; }
  if (current === "\"" || current === "'") return { next: literalEnd(text, index, current), code: true };
  return { next: index + 1, code: true };
}

function commentLine(text: string, state: CommentState): boolean {
  let code = false;
  let index = 0;
  while (index < text.length) {
    const result = state.raw ? scanRaw(text, index, state) : state.block ? scanBlock(text, index, state) : scanCode(text, index, state);
    if (result.unfinished) return state.block ? !code : false;
    if (result.lineComment) return !code;
    code ||= result.code;
    index = result.next;
  }
  return !code;
}

function commentOnly(hunk: PatchHunk): boolean {
  const oldState: CommentState = { block: false, raw: false };
  const newState: CommentState = { block: false, raw: false };
  let changes = 0;
  let onlyComments = true;
  for (const line of hunk.lines) {
    if (line.kind === "ctx") {
      commentLine(line.text, oldState);
      commentLine(line.text, newState);
    } else {
      changes++;
      const state = line.kind === "del" ? oldState : newState;
      if (!commentLine(line.text, state)) onlyComments = false;
    }
  }
  return changes > 0 && onlyComments;
}

function filePath(marker: string): string | undefined {
  const name = marker.slice(4).split("\t", 1)[0]!;
  if (name === "/dev/null") return;
  return clean(name.replace(/^[ab]\//u, ""));
}

function hidden(hunk: PatchHunk): boolean { return commentOnly(hunk); }

interface PatchParseState {
  files: PatchFile[];
  file?: PatchFile;
  oldPath?: string;
  newPath?: string;
  hunk?: PatchHunk;
  added: number;
  removed: number;
}

function finishFile(state: PatchParseState): void {
  if (!state.file) return;
  state.file.path = state.newPath ?? state.oldPath ?? state.file.path;
  state.files.push(state.file);
  state.file = undefined;
  state.oldPath = undefined;
  state.newPath = undefined;
  state.hunk = undefined;
}

function fileHeader(raw: string, state: PatchParseState): boolean {
  if (state.hunk) return false;
  if (raw.startsWith("--- ")) { state.oldPath = filePath(raw); return true; }
  if (raw.startsWith("+++ ")) { state.newPath = filePath(raw); return true; }
  return false;
}

function addHunkLine(raw: string, state: PatchParseState): void {
  if (!state.hunk || raw.startsWith("\\")) return;
  const marker = raw[0];
  if (marker !== "+" && marker !== "-" && marker !== " ") return;
  const kind = marker === "+" ? "add" : marker === "-" ? "del" : "ctx";
  state.hunk.lines.push({ kind, text: clean(raw.slice(1)) });
  if (kind === "add") state.added++;
  if (kind === "del") state.removed++;
}

function readDiffFiles(diff: string, state: PatchParseState): void {
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      finishFile(state);
      state.file = { path: "Go source", hunks: [] };
      continue;
    }
    if (!state.file || fileHeader(raw, state)) continue;
    if (raw.startsWith("@@")) {
      state.hunk = { header: clean(raw), lines: [] };
      state.file.hunks.push(state.hunk);
      continue;
    }
    addHunkLine(raw, state);
  }
}

function trimFile(file: PatchFile, shown: number): { file: PatchFile; shown: number; hidden: number; omitted: number } {
  const visible: PatchHunk[] = [];
  let hiddenHunks = 0;
  let omitted = 0;
  for (const hunk of file.hunks) {
    if (hidden(hunk)) { hiddenHunks++; continue; }
    const lines = hunk.lines.slice(0, Math.max(0, lineLimit - shown));
    omitted += hunk.lines.slice(lines.length).filter(({ kind }) => kind !== "ctx").length;
    shown += lines.length;
    visible.push({ ...hunk, lines });
  }
  return { file: { ...file, hunks: visible }, shown, hidden: hiddenHunks, omitted };
}

function parseFilePatch(diff: string, sha: string): ReportPatch {
  const state: PatchParseState = { files: [], added: 0, removed: 0 };
  readDiffFiles(diff, state);
  finishFile(state);
  let shown = 0;
  let hiddenHunks = 0;
  let omittedLines = 0;
  const files = state.files.map((file) => {
    const trimmed = trimFile(file, shown);
    shown = trimmed.shown;
    hiddenHunks += trimmed.hidden;
    omittedLines += trimmed.omitted;
    return trimmed.file;
  });
  return { sha, files, hiddenHunks, added: state.added, removed: state.removed, omittedLines };
}

export function parseReportPatch(diff: string, sha: string): ReportPatch {
  if (!isSha(sha) && !/^[a-f0-9]{7}$/u.test(sha)) throw new Error("Invalid patch commit SHA.");
  if (Buffer.byteLength(diff) > outputLimit) throw new Error("Git patch output limit exceeded.");
  return parseFilePatch(diff, sha);
}

function normalizeLine(value: unknown): PatchLine | undefined {
  const row = asRecord(value);
  if (!row || typeof row.kind !== "string" || !lineKind.has(row.kind) || typeof row.text !== "string") return;
  return { kind: row.kind as PatchLine["kind"], text: clean(row.text) };
}

function normalizeHunk(value: unknown): PatchHunk | undefined {
  const row = asRecord(value);
  if (!row || typeof row.header !== "string" || !Array.isArray(row.lines)) return;
  const lines = row.lines.map(normalizeLine);
  if (lines.some((line) => !line)) return;
  return { header: clean(row.header), lines: lines as PatchLine[] };
}

function normalizeFile(value: unknown): PatchFile | undefined {
  const row = asRecord(value);
  if (!row || typeof row.path !== "string" || !Array.isArray(row.hunks)) return;
  const hunks = row.hunks.map(normalizeHunk);
  if (hunks.some((hunk) => !hunk)) return;
  return { path: clean(row.path), hunks: hunks as PatchHunk[] };
}

function validPatchCounts(row: Record<string, unknown>): boolean {
  return [row.hiddenHunks, row.added, row.removed, row.omittedLines]
    .every((value) => Number.isSafeInteger(value) && (value as number) >= 0);
}

function normalizePatch(value: unknown, shortSha = false): ReportPatch | MaintainerPatch | undefined {
  const row = asRecord(value);
  const validSha = typeof row?.sha === "string" && (shortSha ? /^[a-f0-9]{7,64}$/u.test(row.sha) : isSha(row.sha));
  if (!row || !validSha || !Array.isArray(row.files) || !validPatchCounts(row)) return;
  const files = row.files.map(normalizeFile);
  if (files.some((file) => !file)) return;
  return { sha: row.sha as string, files: files as PatchFile[], hiddenHunks: row.hiddenHunks as number,
    added: row.added as number, removed: row.removed as number, omittedLines: row.omittedLines as number };
}

function patchAt(repoDir: string, sha: string, displaySha = sha): ReportPatch | undefined {
  if (!isSha(sha)) return;
  checkPath(repoDir);
  const log = crewGitSync(repoDir, ["rev-list", "--parents", "-n", "1", sha], patchTimeoutMs, outputLimit).trim().split(/\s+/u);
  if (log[0] !== sha || !isSha(log[1])) return;
  const diff = crewGitSync(repoDir, ["-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "--no-color",
    "--unified=2", log[1], sha, "--", ":(glob)**/*.go", ":(exclude,glob)**/*_test.go"], patchTimeoutMs, outputLimit);
  return parseReportPatch(diff, displaySha);
}

export function readGitPatch(repoDir: string, sha: string, displaySha = sha): ReportPatch | undefined {
  try { return patchAt(repoDir, sha, displaySha); }
  catch { return; }
}

export function normalizeReportPatch(value: unknown, shortSha = false): ReportPatch | MaintainerPatch | undefined {
  return normalizePatch(value, shortSha);
}

