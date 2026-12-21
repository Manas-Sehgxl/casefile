import type { Check } from "./score-checks.ts";

export const scoreResults = ["matches", "fixes the report, differs from the maintainers", "cannot compare", "wrong", "no fix",
  "right to decline", "should have declined"] as const;
export type ScoreResult = typeof scoreResults[number];
export interface ScoreCase {
  case: string;
  hint: boolean;
  result: ScoreResult;
  outcome?: string;
  reason?: string;
  note?: string;
  a?: Check;
  b?: Check;
  crewReproOnFix?: Check;
  culprit?: { sha: string; ancestor?: boolean; ancestorReason?: string; parent?: string; reproduction?: Check };
}
export interface VerifiedSeal {
  sealedAt: string;
  commitment: string;
  verified: true;
  beforeFirstEvent: boolean;
}

export interface Score {
  sealed: false | VerifiedSeal;
  night: string;
  total: number;
  errors: number;
  hinted: number;
  counts: Record<ScoreResult, number>;
  cases: ScoreCase[];
}

export function summarizeScore(night: string, cases: ScoreCase[], sealed: Score["sealed"] = false): Score {
  const counts = Object.fromEntries(scoreResults.map((result) => [result, 0])) as Score["counts"];
  for (const row of cases) counts[row.result]++;
  return { night, sealed, total: cases.length, errors: cases.filter(({ outcome }) => outcome === "error").length,
    hinted: cases.filter(({ hint }) => hint).length, counts, cases };
}
