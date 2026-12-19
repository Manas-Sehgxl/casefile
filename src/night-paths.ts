import { lstatSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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

export function resolveNightConfigPath(path: string): string {
  checkPath(path);
  const config = realpathSync.native(path);
  checkPath(config);
  if (!config.endsWith(".json") || !statSync(config).isFile()) throw new Error("Expected a regular .json config file.");
  return config;
}

export function confinedDirectory(root: string, input: string): string {
  checkPath(input);
  const path = canonicalPath(resolve(root, input));
  const suffix = relative(root, path);
  if (isAbsolute(suffix) || suffix === ".." || suffix.startsWith(`..${sep}`)) {
    throw new Error("State and run directories must stay inside the config directory.");
  }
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
  if (canonicalPath(path) !== path) throw new Error("Unexpected symbolic link in managed path.");
  return path;
}

export function caseDirectory(stateDir: string, id: string): string {
  if (!caseIdPattern.test(id)) throw new Error("Invalid case id.");
  return pathWithin(stateDir, "cases", id);
}
