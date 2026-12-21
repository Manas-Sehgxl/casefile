import { randomUUID } from "node:crypto";
import { closeSync, constants, fsyncSync, ftruncateSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function syncDir(path: string): void {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function durableWrite(path: string, data: string | Buffer): void {
  const temp = `${path}.${randomUUID()}.tmp`;
  const fd = openSync(temp, "wx", 0o600);
  try {
    try { writeFileSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, path);
    syncDir(dirname(path));
  } catch (error) {
    try { unlinkSync(temp); } catch (cleanup) { if (!missing(cleanup)) throw cleanup; }
    throw error;
  }
}

export function writeJson(path: string, value: unknown): void {
  durableWrite(path, `${JSON.stringify(value)}\n`);
}

export function readBytes(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { return readFileSync(fd); } finally { closeSync(fd); }
}

export function readText(path: string): string {
  return readBytes(path).toString("utf8");
}

// State files are private to this process. Their version is checked at the night boundary.
export function readJson<T>(path: string): T | undefined {
  try { return JSON.parse(readText(path)) as T; }
  catch (error) { if (!missing(error)) throw error; }
}

export function repairJournal(path: string): unknown[] {
  const fd = openSync(path, constants.O_RDWR | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
  try {
    const bytes = readFileSync(fd);
    const end = bytes.lastIndexOf(10) + 1;
    const entries = bytes.subarray(0, end).toString("utf8").split("\n").slice(0, -1).map((line): unknown => JSON.parse(line));
    if (end !== bytes.length) ftruncateSync(fd, end);
    fsyncSync(fd);
    syncDir(dirname(path));
    return entries;
  } finally { closeSync(fd); }
}

export function appendLine(path: string, line: string): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
  try { writeFileSync(fd, `${line}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  syncDir(dirname(path));
}
