import { readJson } from "./durable.ts";
import { readCrewPatch, readMaintainerFixes } from "./report-patch-store.ts";
import type { MaintainerFixes, ReportPatch } from "./report-patch.ts";
import { asRecord } from "./publish-values.ts";
import { caseIdPattern } from "./report-cases.ts";
import type { ReportCase } from "./report-cases.ts";
import type { ReportPatches } from "./report-data.ts";
import { pathWithin } from "./night-paths.ts";
import type { Score } from "./score-data.ts";

export function readReportHints(nightDir: string, score?: Score): ReadonlySet<string> | undefined {
  if (!score?.sealed || !score.sealed.verified) return;
  try {
    const key = asRecord(readJson<unknown>(pathWithin(nightDir, "revealed-key.json")))?.key;
    if (!Array.isArray(key)) return;
    return new Set(key.flatMap((entry: unknown) => {
      const row = asRecord(entry);
      return typeof row?.case === "string" && caseIdPattern.test(row.case) && row.hint === true ? [row.case] : [];
    }));
  } catch { return; }
}

export function readReportPatches(nightDir: string, stateDir: string, cases: readonly ReportCase[]): ReportPatches | undefined {
  const crew: Record<string, ReportPatch> = {};
  for (const row of cases) {
    if (!row.pr) continue;
    const patch = readCrewPatch(stateDir, row.id);
    if (patch) crew[row.id] = patch;
  }
  let maintainers: MaintainerFixes = {};
  try { maintainers = readMaintainerFixes(pathWithin(nightDir, "maintainer-fixes.json")) ?? {}; }
  catch { maintainers = {}; }
  return Object.keys(crew).length || Object.keys(maintainers).length ? { crew, maintainers } : undefined;
}
