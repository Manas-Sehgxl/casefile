import { createHash, randomUUID } from "node:crypto";
import { readdirSync, unlinkSync } from "node:fs";
import { appendLine, missing, readJson, readText, repairJournal, syncDir, writeJson } from "./durable.ts";
import { pathWithin } from "./night-paths.ts";
import type { NightState } from "./night-state.ts";

const runId = /^\d{8}T\d{9}Z$/;
const filename = "supervisor.log";

interface Entry { id: string; at: string; message: string }
interface Pending { after?: string; resume?: string; target?: string; entries: Entry[] }

function runIds(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && runId.exec(entry.name)?.[0] === entry.name)
      .map(({ name }) => name).sort();
  } catch (error) { if (!missing(error)) throw error; return []; }
}

export function readSupervisorLog(nightDir: string): { at: string; message: string }[] {
  try {
    return readText(pathWithin(nightDir, filename)).split("\n").slice(0, -1).flatMap((line) => {
      const row = JSON.parse(line) as Partial<Entry> | null;
      if (typeof row?.at !== "string" || !Number.isFinite(Date.parse(row.at)) || typeof row.message !== "string") return [];
      return [{ at: row.at, message: row.message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").slice(0, 800) }];
    });
  } catch (error) { if (!missing(error)) throw error; return []; }
}

export class SupervisorLog {
  private readonly stateDir: string;
  private readonly runsDir: string;
  private readonly staging: string;
  private readonly pending: Pending;
  private dir?: string;

  constructor(stateDir: string, runsDir: string) {
    this.stateDir = stateDir;
    this.runsDir = runsDir;
    const key = createHash("sha256").update(runsDir).digest("hex");
    this.staging = pathWithin(stateDir, `supervisor-${key}.pending.json`);
    this.pending = readJson<Pending>(this.staging) ?? this.begin();
  }

  private begin(): Pending {
    const state = readJson<NightState>(pathWithin(this.stateDir, "night.json"));
    return { after: runIds(this.runsDir).at(-1), resume: state?.version === 1 && !state.finished ? state.id : undefined, entries: [] };
  }

  record(message: string): void {
    const entry = { id: randomUUID(), at: new Date().toISOString(), message };
    if (this.dir) appendLine(pathWithin(this.dir, filename), JSON.stringify(entry));
    else {
      this.pending.entries.push(entry);
      writeJson(this.staging, this.pending);
      this.flush();
    }
    console.log(`${entry.at} ${message}`);
  }

  flush(): string | undefined {
    if (this.dir || !this.pending.entries.length) return this.dir;
    const ids = runIds(this.runsDir);
    const latest = ids.at(-1);
    const fallback = this.pending.resume;
    const id = this.pending.target ?? (latest && latest > (this.pending.after ?? "") ? latest : fallback);
    if (!id || !ids.includes(id)) return;
    const dir = pathWithin(this.runsDir, id);
    const path = pathWithin(dir, filename);
    this.pending.target = id;
    writeJson(this.staging, this.pending);
    // A killed supervisor can leave the same entry in both files during the handoff.
    const saved = new Set((repairJournal(path) as Entry[]).map(({ id }) => id));
    for (const entry of this.pending.entries) {
      if (!saved.has(entry.id)) appendLine(path, JSON.stringify(entry));
    }
    unlinkSync(this.staging);
    syncDir(this.stateDir);
    this.dir = dir;
    return dir;
  }
}
