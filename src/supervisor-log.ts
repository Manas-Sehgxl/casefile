import { createHash, randomUUID } from "node:crypto";
import { constants, readdirSync, unlinkSync } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { Step } from "./case-state.ts";
import { appendLine, missing, readJson, readText, repairJournal, syncDir, writeJson } from "./durable.ts";
import { caseIdPattern, pathWithin } from "./night-paths.ts";
import type { NightState } from "./night-state.ts";

const runId = /^\d{8}T\d{9}Z$/;
const filename = "supervisor.log";
const steps: Record<Step, true> = { read: true, reproduce: true, challenge: true, history: true,
  fix: true, verify: true, gate: true, finish: true };
const maxSnapshotBytes = 1024 * 1024;

async function readSnapshot<T>(path: string): Promise<T | undefined> {
  if (await realpath(path) !== path) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    const { size } = stat;
    if (!stat.isFile() || size > maxSnapshotBytes) return;
    // The crew publishes each checkpoint by rename, so the open file should not change size.
    const buffer = Buffer.alloc(size + 1);
    const { bytesRead } = await file.read(buffer);
    if (bytesRead === size) return JSON.parse(buffer.toString("utf8", 0, bytesRead)) as T;
  } finally { await file.close(); }
}

export async function plannedKillEnding(stateDir: string): Promise<string | undefined> {
  try {
    const state = await readSnapshot<Pick<NightState, "version" | "finished" | "active">>(join(stateDir, "night.json"));
    if (state?.version !== 1 || (state.finished !== undefined && state.finished !== false)) return;
    if (state.active === undefined) return " while the crew was waiting for new reports.";
    const id = state.active?.id;
    if (typeof id !== "string" || caseIdPattern.exec(id)?.[0] !== id) return;
    const saved = await readSnapshot<{ step?: unknown }>(join(stateDir, "cases", id, "case.json"));
    const step = saved?.step;
    if (typeof step === "string" && Object.hasOwn(steps, step)) return ` while ${id} was at ${step}.`;
  } catch { /* Checkpoints are optional context for the signal. */ }
}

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
