import { createHash } from "node:crypto";
import { readModuleDir } from "./module-dir.ts";
import { mkdirSync } from "node:fs";
import { storeBaseline } from "./crew-go.ts";
import type { CrewGo } from "./crew-go.ts";
import type { NightConfig, Target } from "./night-config.ts";
import { lockNight } from "./night-lock.ts";
import { pathWithin } from "./night-paths.ts";
import { prepareModules } from "./prepare-modules.ts";
import { configurePrograms } from "./programs.ts";

export function goOptions(config: NightConfig, signal?: AbortSignal): CrewGo {
  const cacheDir = pathWithin(config.stateDir, "go-cache");
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  return { cacheDir, timeoutMs: config.timeouts.goMs, concurrency: config.concurrency, signal };
}

export function prepPath(config: NightConfig, target: Target): string {
  const moduleDir = readModuleDir(target.moduleDir);
  const suffix = moduleDir === "." ? "" : `-${createHash("sha256").update(moduleDir).digest("hex")}`;
  return pathWithin(config.stateDir, "prepared", `${target.name}-${target.headSha}${suffix}.json`);
}

export async function prepareNight(config: NightConfig, signal?: AbortSignal): Promise<void> {
  const release = lockNight(config.stateDir);
  try {
    configurePrograms(config.executables, ["git", "podman"]);
    const go = goOptions(config, signal);
    const failures: string[] = [];
    for (const target of config.targets) {
      signal?.throwIfAborted();
      try {
        await prepareModules(target, go, console.log);
        await storeBaseline(target, prepPath(config, target), go);
        console.log(`${target.name}: offline baseline stored.`);
      } catch (error) {
        signal?.throwIfAborted();
        const message = error instanceof Error ? error.message : "Preparation did not complete.";
        failures.push(message.startsWith(`${target.name}: `) ? message : `${target.name}: ${message}`);
      }
    }
    if (failures.length) throw new Error(`Could not prepare ${failures.length} target(s):\n${failures.join("\n")}`);
  } finally { release(); }
}
