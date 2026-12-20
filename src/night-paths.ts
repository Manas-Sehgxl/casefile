import { lstatSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { missing } from "./durable.ts";
import { checkPath } from "./history-git.ts";

export const caseIdPattern = /^[a-z][a-z0-9-]{0,31}-[1-9]\d{0,15}$/;

function exists(path: string): boolean {
  try { lstatSync(path); return true; }
  catch (error) { if (!missing(error)) throw error; return false; }
}

function canonicalPath(path: string): string {
  const suffix: string[] = [];
  let ancestor = path;
  while (!exists(ancestor)) {
    suffix.push(basename(ancestor));
    ancestor = dirname(ancestor);
  }
  // lstat recognizes dangling links, which realpath must reject rather than treating them as missing directories.
  return join(realpathSync.native(ancestor), ...suffix.reverse());
}

export function resolveNightConfigPath(input: string): string;
export function resolveNightConfigPath(input?: string): string | undefined;
export function resolveNightConfigPath(input?: string): string | undefined {
  const name = input ?? "casefile.config.json";
  if (/^[A-Za-z0-9._-]+\.json$/.exec(name)?.[0] !== name) {
    throw new Error("Expected a plain .json config file name in the current working directory.");
  }
  const base = realpathSync.native(process.cwd());
  const prefix = base.endsWith(sep) ? base : base + sep;
  const path = join(base, name);
  let canonical: string;
  try { canonical = realpathSync.native(path); }
  catch (error) {
    // Only an absent default is optional; a dangling default symlink is an error.
    if (input === undefined && missing(error) && !exists(join(base, "casefile.config.json"))) return undefined;
    throw error;
  }
  if (canonical === base || !canonical.startsWith(prefix)) throw new Error("Config must stay inside the current working directory.");
  checkPath(canonical);
  if (!canonical.endsWith(".json") || !statSync(canonical).isFile()) throw new Error("Expected a regular .json config file.");
  return canonical;
}

export function confinedDirectory(root: string, input: string): string {
  checkPath(input);
  const outside = "State and run directories must stay inside the config directory.";
  let path = resolve(root, input);
  if (!path.startsWith(root + sep)) throw new Error(outside);
  path = canonicalPath(path);
  if (!path.startsWith(root + sep)) throw new Error(outside);
  checkPath(path);
  if (exists(path) && !statSync(path).isDirectory()) throw new Error("Expected a directory.");
  return path;
}

export function pathWithin(root: string, ...parts: string[]): string {
  for (const part of parts) {
    checkPath(part);
    if (part === "." || part === ".." || basename(part) !== part || isAbsolute(part)) throw new Error("Invalid path component.");
  }
  const path = resolve(root, ...parts);
  if (!path.startsWith(root + sep)) throw new Error("Managed path must stay inside its root.");
  if (canonicalPath(path) !== path) throw new Error("Unexpected symbolic link in managed path.");
  return path;
}

export function caseDirectory(stateDir: string, id: string): string {
  if (!caseIdPattern.test(id)) throw new Error("Invalid case id.");
  return pathWithin(stateDir, "cases", id);
}
