import { readdirSync, realpathSync, statSync } from "node:fs";
import { readBytes, readText } from "./durable.ts";
import { resolve } from "node:path";
import { checkPath, checkSha } from "./history-git.ts";
import { caseIdPattern, confinedDirectory, pathWithin, resolveNightConfigPath } from "./night-paths.ts";
import { readModelChoice } from "./model-choice.ts";
import type { ModelChoice } from "./model-choice.ts";
import { repoName } from "./publisher-command.ts";
import type { Program } from "./programs.ts";
import type { Report } from "./prompts/crew.ts";
import { readModuleDir } from "./module-dir.ts";

export interface Target {
  name: string;
  repoDir: string;
  headSha: string;
  githubRepo: string;
  sonarProjectKey: string;
  reportsDir: string;
  moduleDir?: string;
}

export interface NightConfig {
  targets: Target[];
  stateDir: string;
  runsDir: string;
  minHours: number;
  concurrency: number;
  timeouts: { askMs: number; workMs: number; goMs: number; gateMs: number; pollMs: number };
  publish: boolean;
  model?: ModelChoice;
  caseModels?: Record<string, ModelChoice>;
  executables: Partial<Record<Program, string>>;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object.");
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, max = 4096): string {
  if (typeof value !== "string" || value.length > max) throw new Error(`Invalid ${label}.`);
  return value;
}

function directory(root: string, value: unknown): string {
  const input = text(value, "directory");
  checkPath(input);
  const canonical = realpathSync.native(resolve(root, input));
  checkPath(canonical);
  if (!statSync(canonical).isDirectory()) throw new Error("Expected a directory.");
  return canonical;
}

function number(value: unknown, label: string, min: number, max: number, integer = true): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

const targetNamePattern = /^[a-z][a-z0-9-]{0,31}$/;

function target(value: unknown, root: string): Target {
  const row = object(value);
  const name = text(row.name, "target name");
  if (!targetNamePattern.test(name)) throw new Error("Invalid target name.");
  const headSha = text(row.headSha, "head SHA");
  checkSha(headSha);
  const sonarProjectKey = text(row.sonarProjectKey, "Sonar project key");
  if (!/^[A-Za-z0-9_.:-]{1,400}$/.test(sonarProjectKey)) throw new Error("Invalid Sonar project key.");
  const moduleDir = readModuleDir(row.moduleDir);
  return { name, headSha, sonarProjectKey, githubRepo: repoName(text(row.githubRepo, "GitHub repo")),
    repoDir: directory(root, row.repoDir), reportsDir: directory(root, row.reportsDir), ...(moduleDir !== "." && { moduleDir }) };
}

function nightDirectories(root: string, row: Record<string, unknown>): Pick<NightConfig, "stateDir" | "runsDir"> {
  return { stateDir: confinedDirectory(root, text(row.stateDir ?? ".casefile", "stateDir")),
    runsDir: confinedDirectory(root, text(row.runsDir ?? "runs", "runsDir")) };
}

interface ConfigDocument {
  root: string;
  row: Record<string, unknown>;
}

function readConfig(path: string): ConfigDocument;
function readConfig(path?: string): ConfigDocument | undefined;
function readConfig(path?: string): ConfigDocument | undefined {
  const root = realpathSync.native(process.cwd());
  const config = resolveNightConfigPath(path);
  if (config === undefined) return;
  return { root, row: object(JSON.parse(readText(config))) };
}

function configuredTargetName(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || !("name" in value)) return;
  const { name } = value;
  if (typeof name === "string" && targetNamePattern.exec(name)?.[0] === name) return name;
}

export function loadNightDirectories(path: string): Pick<NightConfig, "stateDir" | "runsDir"> & { targetLabel?: string } {
  const { root, row } = readConfig(path);
  const targets: unknown[] = Array.isArray(row.targets) ? row.targets : [];
  const targetLabel = targets.map(configuredTargetName).filter((name) => name !== undefined).join(", ");
  return { ...nightDirectories(root, row), ...(targetLabel && { targetLabel }) };
}

export function loadTargetModuleDirs(path?: string): Map<string, string> {
  const row = readConfig(path)?.row;
  if (!Array.isArray(row?.targets)) return new Map();
  return new Map(row.targets.map((value: unknown) => {
    const target = object(value);
    const name = text(target.name, "target name");
    if (targetNamePattern.exec(name)?.[0] !== name) throw new Error("Invalid target name.");
    return [name, readModuleDir(target.moduleDir)];
  }));
}

export function reportDirectories(config?: string): Pick<NightConfig, "stateDir" | "runsDir"> {
  const { root, row } = readConfig(config) ?? { root: realpathSync.native(process.cwd()), row: {} };
  return nightDirectories(root, row);
}

function caseModels(value: unknown): Record<string, ModelChoice> {
  return Object.fromEntries(Object.entries(object(value)).map(([id, model]) => {
    if (caseIdPattern.exec(id)?.[0] !== id) throw new Error("Invalid case id in caseModels.");
    return [id, readModelChoice(model)];
  }));
}

export function loadNightConfig(path: string): NightConfig {
  const { root, row } = readConfig(path);
  if (!Array.isArray(row.targets) || !row.targets.length) throw new Error("Expected at least one target.");
  const targets = row.targets.map((value: unknown) => target(value, root));
  if (new Set(targets.map(({ name }) => name)).size !== targets.length) throw new Error("Duplicate target name.");
  if (typeof row.publish !== "boolean") throw new Error("Set publish to true or false.");
  const timers = object(row.timeouts ?? {});
  const timer = (key: string, fallback: number) => number(timers[key] ?? fallback, key, 1, 2_147_483_647);
  const executables: NightConfig["executables"] = {};
  const overrides = object(row.executables ?? {});
  for (const key of ["tirion", "git", "podman", "gh", "tar"] as const) {
    if (overrides[key] !== undefined) executables[key] = text(overrides[key], "executable");
  }
  return { targets, executables, publish: row.publish, ...nightDirectories(root, row),
    ...(row.model !== undefined && { model: readModelChoice(row.model) }),
    ...(row.caseModels !== undefined && { caseModels: caseModels(row.caseModels) }),
    minHours: number(row.minHours ?? 0, "minHours", 0, 168, false),
    concurrency: number(row.concurrency ?? 3, "concurrency", 1, 16),
    timeouts: { askMs: timer("askMs", 180_000), workMs: timer("workMs", 900_000),
      goMs: timer("goMs", 300_000), gateMs: timer("gateMs", 300_000), pollMs: timer("pollMs", 5_000) } };
}

export function reportFilesFor(target: Target, invalid: () => void): { report: Report; bytes: Buffer }[] {
  const reports: { report: Report; bytes: Buffer }[] = [];
  for (const entry of readdirSync(target.reportsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      const bytes = readBytes(pathWithin(target.reportsDir, entry.name));
      const row = object(JSON.parse(bytes.toString("utf8")));
      const createdAt = text(row.createdAt, "createdAt", 40);
      if (!/^\d{4}-\d{2}-\d{2}T/.test(createdAt) || !Number.isFinite(Date.parse(createdAt))) throw new Error("Invalid report date.");
      reports.push({ bytes, report: { number: number(row.number, "issue number", 1, Number.MAX_SAFE_INTEGER),
        title: text(row.title, "title", 1_000), body: text(row.body, "body", 100_000), createdAt,
        ...(row.hint === true && { hint: true as const }) } });
    } catch { invalid(); }
  }
  return reports;
}

export function reportsFor(target: Target, invalid: () => void): Report[] {
  const reports = reportFilesFor(target, invalid).map(({ report }) => report);
  reports.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.number - b.number);
  return reports.filter((report, index) => reports.findIndex(({ number }) => report.number === number) === index);
}
