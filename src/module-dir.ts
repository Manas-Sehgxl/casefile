import { lstatSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { modulePath } from "./go-source.ts";
import { checkSha, git } from "./history-git.ts";

export function readModuleDir(value: unknown = "."): string {
  if (value === ".") return value;
  if (typeof value !== "string" || value.length > 4096 || value.split("/").some((part) =>
    part.length > 255 || /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.exec(part)?.[0] !== part)) {
    throw new Error("Invalid moduleDir: expected a plain repository-relative folder or '.'.");
  }
  return value;
}

export function moduleFile(moduleDir: string | undefined, file: string): string {
  const dir = readModuleDir(moduleDir);
  return dir === "." ? file : `${dir}/${file}`;
}

export function moduleRelative(moduleDir: string | undefined, file: string): string | undefined {
  const dir = readModuleDir(moduleDir);
  if (dir === ".") return file;
  if (file === dir) return ".";
  if (file.startsWith(`${dir}/`)) return file.slice(dir.length + 1);
}

export function goDiagnosticPath(file: string, moduleDir?: string): string {
  if (file.startsWith("/work/")) return file.slice(6);
  if (file.startsWith("/")) return file;
  const dir = readModuleDir(moduleDir);
  return dir === "." ? file.replace(/^\.\//, "") : posix.join(dir, file);
}

export function goDiagnostic(text: string, moduleDir?: string): string {
  if (readModuleDir(moduleDir) === ".") return text;
  return text.replace(/^(\s*(?:vet: )?)([\w./-]+\.go)(?=:\d+:)/u,
    (_, prefix: string, file: string) => prefix + goDiagnosticPath(file, moduleDir));
}

export function checkoutModuleDir(root: string, moduleDir?: string): string | undefined {
  const dir = readModuleDir(moduleDir);
  if (dir === ".") return root;
  for (const part of dir.split("/")) {
    root = join(root, part);
    if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return;
  }
  return root;
}

export function checkoutModulePath(root: string, moduleDir?: string): string | undefined {
  const dir = checkoutModuleDir(root, moduleDir);
  if (!dir) return;
  const mod = join(dir, "go.mod");
  if (lstatSync(mod, { throwIfNoEntry: false })?.isFile()) return modulePath(readFileSync(mod, "utf8"));
}

export async function gitModulePath(repo: string, sha: string, moduleDir?: string, signal?: AbortSignal): Promise<string | undefined> {
  checkSha(sha);
  const file = moduleFile(moduleDir, "go.mod");
  const entry = await git(repo, ["ls-tree", sha, "--", file], signal);
  if (/^100(?:644|755) blob /.test(entry)) return modulePath(await git(repo, ["show", `${sha}:${file}`], signal));
}
