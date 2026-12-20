import { asRecord, oneLine } from "./publish-values.ts";
import type { GoRunResult } from "./go-runner.ts";
import { goDiagnostic, goDiagnosticPath } from "./module-dir.ts";

export interface VetFinding { pkg: string; file: string; message: string; count: number }

function key({ pkg, file, message }: VetFinding): string { return JSON.stringify([pkg, file, message]); }

function unusable(detail?: string): Error {
  const reason = detail && oneLine(detail, 400);
  return new Error(`go vet did not complete with usable output${reason ? `: ${reason}` : "."}`);
}

function objectEnd(text: string, start: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === "\\") i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === "{") depth++;
    else if (!quoted && char === "}" && --depth === 0) return i + 1;
  }
  throw unusable("incomplete JSON object");
}

function* objects(output: string, moduleDir?: string): Generator<Record<string, unknown>> {
  for (let start = 0; start < output.length;) {
    if (/\s/u.test(output[start]!)) { start++; continue; }
    if (output[start] !== "{") {
      const newline = output.indexOf("\n", start);
      const end = newline < 0 ? output.length : newline;
      const line = output.slice(start, end);
      if (!line.startsWith("# ") && !line.startsWith("go: downloading ")) throw unusable(goDiagnostic(line, moduleDir));
      start = end + 1;
      continue;
    }
    const end = objectEnd(output, start);
    let value: unknown;
    try { value = JSON.parse(output.slice(start, end)); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; throw unusable("invalid JSON object"); }
    yield record(value);
    start = end;
  }
}

function record(value: unknown): Record<string, unknown> {
  const row = asRecord(value);
  if (!row) throw unusable("invalid vet output structure");
  return row;
}

function analyzerFindings(pkg: string, value: unknown): VetFinding[] {
  if (!Array.isArray(value)) {
    const { error } = record(value);
    throw unusable(typeof error === "string" ? error : "invalid analyzer output");
  }
  return value.map((item: unknown) => {
    const { posn, message } = record(item);
    const path = typeof posn === "string" && posn.replace(/:\d+:\d+$/, "");
    if (!path || path === posn || typeof message !== "string") throw unusable("invalid vet diagnostic");
    return { pkg, file: path, message, count: 1 };
  });
}

function* packageFindings(row: Record<string, unknown>): Generator<VetFinding> {
  for (const [pkg, analyzers] of Object.entries(row)) {
    for (const analyzer of Object.values(record(analyzers))) yield* analyzerFindings(pkg, analyzer);
  }
}

export function vetFindings(result: GoRunResult, moduleDir?: string): VetFinding[] {
  if (result.timedOut || result.exitCode === null || result.output.includes("[casefile: output truncated]")) throw unusable();
  const findings = new Map<string, VetFinding>();
  let seen = false;
  for (const row of objects(result.output, moduleDir)) {
    seen = true;
    for (const finding of packageFindings(row)) {
      finding.file = goDiagnosticPath(finding.file, moduleDir);
      const id = key(finding);
      const previous = findings.get(id);
      if (previous) previous.count++;
      else findings.set(id, finding);
    }
  }
  if (!seen || result.exitCode !== 0) throw unusable();
  return [...findings.values()];
}

export function newVetFindings(baseline: readonly VetFinding[], current: readonly VetFinding[]): string[] {
  const old = new Map(baseline.map((finding) => [key(finding), finding.count]));
  return current.flatMap((finding) => {
    const count = finding.count - (old.get(key(finding)) ?? 0);
    return count > 0 ? [oneLine(`${finding.pkg} ${finding.file}: ${finding.message}${count === 1 ? "" : ` (${count} new)`}`, 400)] : [];
  });
}
