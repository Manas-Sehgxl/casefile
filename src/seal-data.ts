import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { readText } from "./durable.ts";
import { checkPath } from "./history-git.ts";
import { reportFilesFor } from "./night-config.ts";
import type { NightConfig } from "./night-config.ts";
import { caseIdPattern } from "./night-paths.ts";
import { asRecord } from "./publish-values.ts";
import { isSha } from "./report-cases.ts";

export interface SealedCase { case: string; sha256: string }
export interface Seal { version: 1; sealedAt: string; backlog: SealedCase[]; casefileCommit?: string; commitment: string }
export interface RevealedKey { key: Record<string, unknown>[]; nonce: string }

function caseId(value: unknown): value is string {
  return typeof value === "string" && caseIdPattern.exec(value)?.[0] === value;
}

function hex256(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 && /^[a-f0-9]+$/.test(value);
}

function isoTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

// Keep canonical keys and commitments ordered independently of the machine's locale.
export function compareSealNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byCase(a: { case: string }, b: { case: string }): number {
  return compareSealNames(a.case, b.case);
}

export function resolveSealJsonName(name: string, flag: "--sealed" | "--revealed"): string {
  if (/^[A-Za-z0-9._-]+\.json$/.exec(name)?.[0] !== name) {
    throw new Error(`Expected ${flag} to be a plain .json file name in the current working directory.`);
  }
  return join(realpathSync.native(process.cwd()), name);
}

export function readSealJson(path: string, label: string): unknown {
  checkPath(path);
  if (!lstatSync(path).isFile()) throw new Error(`Expected a regular ${label} file.`);
  const text = readText(path);
  try { return JSON.parse(text); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; throw new Error(`Invalid JSON in ${label}.`); }
}

export function sealBacklog(config: NightConfig): SealedCase[] {
  const rows = config.targets.flatMap((target) => reportFilesFor(target, () => {
    throw new Error(`Invalid report file for ${target.name}; cannot verify the backlog.`);
  }).map(({ report, bytes }) => ({ case: `${target.name}-${report.number}`, sha256: createHash("sha256").update(bytes).digest("hex") })));
  if (new Set(rows.map((row) => row.case)).size !== rows.length) throw new Error("Duplicate case id in report backlog.");
  return rows.sort(byCase);
}

function sortedObject(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(value).sort(compareSealNames).map((name) => [name, sortedValue(value[name])]));
}

function sortedValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedValue);
  const row = asRecord(value);
  return row ? sortedObject(row) : value;
}

export function canonicalKey(value: unknown): RevealedKey["key"] {
  if (!Array.isArray(value)) throw new Error("Expected an array of answers in the key.");
  const rows = value.map((entry: unknown) => {
    const row = asRecord(entry);
    if (!row || !caseId(row.case)) throw new Error("Invalid case id in answer key.");
    return { ...row, case: row.case };
  }).sort(byCase);
  if (new Set(rows.map((row) => row.case)).size !== rows.length) throw new Error("Duplicate case id in answer key.");
  return rows.map(sortedObject);
}

export function keyCommitment({ key, nonce }: RevealedKey): string {
  if (!hex256(nonce)) throw new Error("Expected a 32-byte nonce in lowercase hex.");
  const json = JSON.stringify(canonicalKey(key));
  return createHash("sha256").update(Buffer.from(nonce, "hex")).update(json, "utf8").digest("hex");
}

export function readSeal(path: string): Seal {
  const row = asRecord(readSealJson(path, "public seal"));
  if (!row || row.version !== 1 || !isoTime(row.sealedAt) || !hex256(row.commitment) || !Array.isArray(row.backlog) ||
    (row.casefileCommit !== undefined && (!isSha(row.casefileCommit) || row.casefileCommit.trim() !== row.casefileCommit))) {
    throw new Error("Invalid public seal.");
  }
  const backlog = row.backlog.map((value: unknown): SealedCase => {
    const item = asRecord(value);
    if (!item || !caseId(item.case) || !hex256(item.sha256)) throw new Error("Invalid backlog in public seal.");
    return { case: item.case, sha256: item.sha256 };
  }).sort(byCase);
  if (new Set(backlog.map((item) => item.case)).size !== backlog.length) throw new Error("Duplicate case id in public seal backlog.");
  return { version: 1, sealedAt: row.sealedAt, backlog, casefileCommit: row.casefileCommit, commitment: row.commitment };
}

export function readRevealedKey(path: string): RevealedKey {
  const row = asRecord(readSealJson(path, "sealed key"));
  if (!hex256(row?.nonce)) throw new Error("Invalid nonce in sealed key.");
  return { key: canonicalKey(row.key), nonce: row.nonce };
}

export function privateKeyPath(answersFile: string, commitment: string): string {
  if (!hex256(commitment)) throw new Error("Invalid seal commitment.");
  checkPath(answersFile);
  return `${answersFile}.${commitment}.sealed.json`;
}
