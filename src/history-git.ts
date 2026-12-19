import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { program } from "./programs.ts";

const exec = promisify(execFile);

export function checkSha(sha: string): void {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) throw new Error("Expected a full Git commit SHA.");
}

export function checkPath(path: string): void {
  if (!path || /[\x00-\x1f\x7f]/.test(path)) throw new Error("Invalid filesystem path.");
}

export async function git(repoDir: string, args: readonly string[], signal?: AbortSignal): Promise<string> {
  checkPath(repoDir);
  const { stdout } = await exec(program("git"), ["--no-replace-objects", ...args], {
    cwd: repoDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, signal,
  });
  return stdout;
}

export async function gitBlob(repoDir: string, sha: string, signal?: AbortSignal): Promise<Buffer> {
  checkPath(repoDir);
  checkSha(sha);
  const { stdout } = await exec(program("git"), ["--no-replace-objects", "cat-file", "blob", sha], {
    cwd: repoDir, encoding: "buffer", maxBuffer: 64 * 1024 * 1024, signal,
  });
  return stdout;
}

type Version = { core: bigint[]; pre: string[] };

function version(tag: string): Version | undefined {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/.exec(tag);
  if (!match) return;
  const pre = match[4]?.split(".") ?? [];
  if (pre.some((part) => /^0\d+$/.test(part))) return;
  return { core: match.slice(1, 4).map(BigInt), pre };
}

function compare<T extends string | bigint>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePart(a: string, b: string): number {
  const numericA = /^\d+$/.test(a);
  const numericB = /^\d+$/.test(b);
  if (numericA && numericB) return compare(BigInt(a), BigInt(b));
  if (numericA !== numericB) return numericA ? -1 : 1;
  return compare(a, b);
}

function compareVersion(a: Version, b: Version): number {
  for (const [i, part] of a.core.entries()) {
    const order = compare(part, b.core[i]!);
    if (order) return order;
  }
  if (!a.pre.length || !b.pre.length) return compare(BigInt(!a.pre.length), BigInt(!b.pre.length));
  for (const [i, part] of a.pre.slice(0, b.pre.length).entries()) {
    const order = comparePart(part, b.pre[i]!);
    if (order) return order;
  }
  return compare(BigInt(a.pre.length), BigInt(b.pre.length));
}

export interface Release {
  tag: string;
  sha: string;
}

export async function releases(repoDir: string, headSha: string, signal?: AbortSignal): Promise<Release[]> {
  checkSha(headSha);
  const output = await git(repoDir, ["tag", "--merged", headSha, "--format=%(refname:strip=2)%09%(objectname)%09%(*objectname)"], signal);
  const tags = output.trimEnd().split("\n").flatMap((line) => {
    const [tag, object, peeled] = line.split("\t");
    const parsed = tag && version(tag);
    if (!tag || !parsed || !object) return [];
    const sha = peeled || object;
    checkSha(sha);
    return [{ tag, sha, version: parsed }];
  });
  return tags.sort((a, b) => compareVersion(b.version, a.version) || compare(a.tag, b.tag))
    .map(({ tag, sha }) => ({ tag, sha }));
}
