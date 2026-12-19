import { createHash } from "node:crypto";
import { readJson, writeJson } from "./durable.ts";
import type { NightConfig, Target } from "./night-config.ts";
import { preflightNight } from "./night-preflight.ts";
import type { Report } from "./prompts/crew.ts";

export interface Job { id: string; target: Target; report: Report }
export interface NightState {
  version: 1; id: string; started: number; idTime?: number; config: string; finished?: boolean;
  active?: Job; retrying?: boolean; retries?: Job[]; runningMs?: number;
}

export async function openNight(path: string, config: NightConfig, now: () => number,
  options: { fetch?: typeof fetch; signal?: AbortSignal }): Promise<{ state: NightState; resumed: boolean; warnings: string[] }> {
  const saved = readJson<NightState>(path);
  const hash = createHash("sha256").update(JSON.stringify(config)).digest("hex");
  const warnings: string[] = [];
  if (saved?.version === 1 && !saved.finished) {
    if (saved.config !== hash) throw new Error("Config differs from the unfinished night.");
    if (!/^\d{8}T\d{9}Z$/.test(saved.id)) throw new Error("Invalid saved night id.");
    return { state: saved, resumed: true, warnings };
  }
  if (saved && saved.version !== 1) throw new Error("Unsupported night state version.");
  await preflightNight(config, options.fetch, options.signal, (warning) => warnings.push(warning));
  const started = now();
  const idTime = Math.max(started, (saved?.idTime ?? saved?.started ?? -1) + 1);
  const id = new Date(idTime).toISOString().replace(/[-:.]/g, "");
  const state: NightState = { version: 1, id, started, idTime, config: hash };
  writeJson(path, state);
  return { state, resumed: false, warnings };
}
