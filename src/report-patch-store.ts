import { realpathSync, statSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import { readJson, writeJson } from "./durable.ts";
import { checkPath } from "./history-git.ts";
import { caseDirectory, pathWithin } from "./night-paths.ts";
import { asRecord } from "./publish-values.ts";
import { isSha } from "./report-cases.ts";
import { normalizeReportPatch, readGitPatch } from "./report-patch.ts";
import type { MaintainerFixes, MaintainerPatch, ReportPatch } from "./report-patch.ts";

function safeCandidateDir(stateDir: string, input: unknown): string | undefined {
  if (typeof input !== "string" || !isAbsolute(input)) return;
  checkPath(input);
  const root = realpathSync.native(stateDir);
  const dir = realpathSync.native(input);
  if (!dir.startsWith(`${root}${sep}`) || !statSync(dir).isDirectory()) return;
  return dir;
}

function savedCandidate(stateDir: string, caseId: string): { dir?: string; sha: string } | undefined {
  const caseDir = caseDirectory(stateDir, caseId);
  for (let attempt = 3; attempt >= 1; attempt--) {
    let value: unknown;
    try { value = readJson<unknown>(pathWithin(caseDir, `candidate-result-${attempt}.json`)); }
    catch { continue; }
    const candidate = asRecord(asRecord(value)?.candidate);
    if (!candidate || !isSha(candidate.sha)) continue;
    let dir: string | undefined;
    try { dir = safeCandidateDir(stateDir, candidate.dir); }
    catch { dir = undefined; }
    return { dir, sha: candidate.sha };
  }
}

export function readCrewPatch(stateDir: string, caseId: string): ReportPatch | undefined {
  try {
    const caseDir = caseDirectory(stateDir, caseId);
    const cached = readStoredCrewPatch(pathWithin(caseDir, "fix-patch.json"));
    const candidate = savedCandidate(stateDir, caseId);
    if (!candidate) return cached;
    if (cached?.sha === candidate.sha) return cached;
    if (!candidate.dir) return;
    const patch = readGitPatch(candidate.dir, candidate.sha);
    if (!patch) return;
    writeJson(pathWithin(caseDir, "fix-patch.json"), patch);
    return patch;
  } catch { return; }
}

function readStoredCrewPatch(path: string): ReportPatch | undefined {
  const patch = normalizeReportPatch(readJson<unknown>(path));
  return patch && isSha(patch.sha) ? patch : undefined;
}

export function maintainerPatch(repoDir: string, sha: string): MaintainerPatch | undefined {
  if (!isSha(sha)) return;
  try {
    const patch = readGitPatch(repoDir, sha, sha.slice(0, 7));
    return patch ? { ...patch, sha: sha.slice(0, 7) } : undefined;
  } catch { return; }
}

export function writeMaintainerFixes(path: string, rows: readonly { case: string; repoDir: string; sha: string }[]): MaintainerFixes {
  const fixes: MaintainerFixes = {};
  for (const row of rows) {
    const patch = maintainerPatch(row.repoDir, row.sha);
    if (patch) fixes[row.case] = patch;
  }
  writeJson(path, fixes);
  return fixes;
}

export function readMaintainerFixes(path: string): MaintainerFixes | undefined {
  try {
    const value = asRecord(readJson<unknown>(path));
    if (!value) return;
    const fixes: MaintainerFixes = {};
    for (const [caseId, patch] of Object.entries(value)) {
      if (!/^[a-z][a-z0-9-]{0,31}-[1-9]\d{0,15}$/u.test(caseId)) continue;
      const record = normalizeReportPatch(patch, true);
      if (record) fixes[caseId] = record as MaintainerPatch;
    }
    return fixes;
  } catch { return; }
}
