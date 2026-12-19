import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { missing, syncDir, writeJson } from "./durable.ts";

function startTime(): string {
  const stat = readFileSync("/proc/self/stat", "utf8");
  const ticks = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  if (!ticks || !/^\d+$/.test(ticks)) throw new Error("Could not read process start time.");
  return ticks;
}

export function lockNight(stateDir: string): () => void {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const fd = openSync(join(stateDir, ".night.guard"), "a", 0o600);
  const path = join(stateDir, "night.lock");
  try {
    // The child locks the inherited open file description. The kernel releases it when the last fd closes.
    const result = spawnSync("/usr/bin/flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error("Another process holds the state directory lock.");
    writeJson(path, { pid: process.pid, startTime: startTime() });
    return () => {
      try { unlinkSync(path); syncDir(stateDir); }
      catch (error) { if (!missing(error)) throw error; }
      finally { closeSync(fd); }
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
