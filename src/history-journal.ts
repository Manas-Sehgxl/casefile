import { createHash } from "node:crypto";
import { closeSync, fsyncSync, ftruncateSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { checkPath, checkSha } from "./history-git.ts";
import type { Verdict } from "./verdict.ts";

interface Journal {
  known: Map<string, Verdict>;
  append: (sha: string, verdict: Verdict) => void;
  close: () => void;
}

function readRecord(line: string): { sha: string; reproHash: string; verdict: Verdict } {
  const value: unknown = JSON.parse(line);
  if (!value || typeof value !== "object" || !("sha" in value) || typeof value.sha !== "string" ||
      !("reproHash" in value) || typeof value.reproHash !== "string" || !/^[a-f0-9]{64}$/.test(value.reproHash) ||
      !("verdict" in value)) throw new Error("Invalid history journal record.");
  checkSha(value.sha);
  return { sha: value.sha, reproHash: value.reproHash, verdict: validateVerdict(value.verdict) };
}

function validateVerdict(value: unknown): Verdict {
  if (!value || typeof value !== "object" || !("kind" in value)) throw new Error("Invalid verdict.");
  if (value.kind === "bug" || value.kind === "good") return { kind: value.kind };
  if (value.kind === "untestable" && "reason" in value && typeof value.reason === "string" && value.reason.trim()) {
    return { kind: "untestable", reason: value.reason };
  }
  throw new Error("Invalid verdict.");
}

function syncParent(path: string): void {
  const dir = openSync(dirname(path), "r");
  try { fsyncSync(dir); } finally { closeSync(dir); }
}

function writeLine(fd: number, record: object): void {
  const bytes = Buffer.from(`${JSON.stringify(record)}\n`);
  let written = 0;
  while (written < bytes.length) {
    const count = writeSync(fd, bytes, written, bytes.length - written);
    if (!count) throw new Error("Short write to history journal.");
    written += count;
  }
  fsyncSync(fd);
}

export function openJournal(path: string, repro: string): Journal {
  checkPath(path);
  const reproHash = createHash("sha256").update(repro).digest("hex");
  const fd = openSync(path, "a+", 0o600);
  try {
    const bytes = readFileSync(fd);
    const end = bytes.lastIndexOf(10) + 1;
    const known = new Map<string, Verdict>();
    const complete = bytes.subarray(0, end).toString("utf8");
    for (const line of complete.split("\n").slice(0, -1)) {
      const record = readRecord(line);
      if (record.reproHash === reproHash) known.set(record.sha, record.verdict);
    }
    if (end !== bytes.length) ftruncateSync(fd, end);
    fsyncSync(fd);
    syncParent(path);
    return {
      known,
      append(sha, verdict) {
        checkSha(sha);
        const checked = validateVerdict(verdict);
        writeLine(fd, { sha, reproHash, verdict: checked });
        known.set(sha, checked);
      },
      close: () => closeSync(fd),
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
