import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

export type Program = "tirion" | "git" | "podman" | "gh" | "tar" | "go" | "systemd-inhibit";

export function resolveProgram(name: Program, override?: string): string {
  if (override !== undefined && (!isAbsolute(override) || /[\x00-\x1f\x7f]/.test(override))) {
    throw new Error(`Expected an absolute executable path for ${name}.`);
  }
  const candidates = override === undefined
    ? (process.env.PATH ?? "").split(delimiter).filter(isAbsolute).map((dir) => join(dir, name))
    : [override];
  for (const candidate of candidates) {
    try {
      const path = realpathSync(candidate);
      if (!statSync(path).isFile()) continue;
      accessSync(path, constants.X_OK);
      return path;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && ["EACCES", "ENOENT", "ENOTDIR"].includes(String(error.code)))) throw error;
    }
  }
  throw new Error(`Could not resolve ${name} to an executable file.`);
}

const programs = new Map<Program, string>();

export function configurePrograms(overrides: Partial<Record<Program, string>>, names: readonly Program[]): void {
  for (const name of names) programs.set(name, resolveProgram(name, overrides[name]));
}

export function program(name: Program): string {
  return programs.get(name) ?? resolveProgram(name);
}
