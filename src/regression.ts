import { lstatSync, mkdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { Snapshot } from "./crew-checkout.ts";
import { durableWrite, missing } from "./durable.ts";
import { checkoutModuleDir, checkoutModulePath, moduleFile } from "./module-dir.ts";
import { detectReproModule, goImports, goPackageName, renameRepro, rewriteImports } from "./go-source.ts";
import type { Report } from "./prompts/crew.ts";

export interface Regression { dir: string; name: string }

export function checkTestDir(dir: string): void {
  if (dir !== "." && !/^[a-z0-9_][a-z0-9_.-]*(?:\/[a-z0-9_][a-z0-9_.-]*)*$/i.test(dir)) throw new Error("Invalid Go test directory.");
}

function importedDirs(source: string, mod: string): Set<string> {
  return new Set(goImports(source).flatMap((path) => {
    if (path === mod) return ["."];
    if (path.startsWith(`${mod}/`)) return [path.slice(mod.length + 1)];
    return [];
  }));
}

function testPackages(root: string, original: Snapshot, dirs: Set<string>): Map<string, Set<string>> {
  const packages = new Map<string, Set<string>>();
  for (const [file, entry] of Object.entries(original)) {
    if (!entry.file || !file.endsWith("_test.go")) continue;
    const dir = posix.dirname(file);
    if (!dirs.has(dir)) continue;
    const pkg = goPackageName(readFileSync(join(root, file), "utf8"));
    if (pkg) {
      if (!packages.has(dir)) packages.set(dir, new Set());
      packages.get(dir)!.add(pkg.endsWith("_test") ? pkg : `${pkg}_test`);
    }
  }
  return packages;
}

function exists(path: string): boolean {
  try { lstatSync(path); return true; }
  catch (error) { if (!missing(error)) throw error; return false; }
}

function placement(root: string, source: string, mod: string | undefined, original: Snapshot, number: number) {
  if (mod) {
    const packages = testPackages(root, original, importedDirs(source, mod));
    if (packages.size === 1) {
      const [dir, names] = [...packages][0]!;
      const file = `casefile_${number}_test.go`;
      const [pkg] = names;
      if (names.size === 1 && pkg && !exists(join(root, dir, file))) return { dir, file, pkg };
    }
  }
  return { dir: "casefile_repro", file: "regression_test.go", pkg: "casefile_repro" };
}

export function writeRegression(root: string, original: Snapshot, source: string, report: Report, moduleDir?: string): Regression {
  if (!Number.isSafeInteger(report.number) || report.number < 1) throw new Error("Invalid report number.");
  const mod = checkoutModulePath(root, moduleDir);
  const work = checkoutModuleDir(root, moduleDir);
  if (!work || !mod) throw new Error("Checkout has no usable Go module.");
  const prefix = moduleFile(moduleDir, "");
  const entries = Object.entries(original).filter(([file]) => file.startsWith(prefix));
  const local = Object.fromEntries(entries.map(([file, entry]) => [file.slice(prefix.length), entry]));
  const rewritten = rewriteImports(source, detectReproModule(source, mod), mod);
  const { dir, file, pkg } = placement(work, rewritten, mod, local, report.number);
  checkTestDir(dir);
  const path = join(work, dir);
  if (!exists(path)) mkdirSync(path, { mode: 0o700 });
  if (!lstatSync(path).isDirectory() || exists(join(path, file))) throw new Error("Regression test path is not available.");
  const words = (report.title.match(/[A-Za-z0-9]+/g) ?? []).slice(0, 8);
  const label = words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join("").slice(0, 80);
  const name = `Test${label || "ReportedRegression"}_${report.number}`;
  durableWrite(join(path, file), renameRepro(rewritten, pkg, name));
  return { dir: dir === "." ? moduleDir ?? "." : moduleFile(moduleDir, dir), name };
}
