import { oneLine } from "./publish-values.ts";
import type { GoRunResult } from "./go-runner.ts";

export interface VetFinding { pkg: string; file: string; message: string; count: number }

function key({ pkg, file, message }: VetFinding): string { return JSON.stringify([pkg, file, message]); }

export function vetFindings(result: GoRunResult): VetFinding[] {
  const unusable = () => new Error("go vet did not complete with usable output.");
  if (result.timedOut || result.exitCode === null || result.output.includes("[casefile: output truncated]")) throw unusable();
  const findings = new Map<string, VetFinding>();
  let pkg: string | undefined;
  for (const line of result.output.split("\n")) {
    if (!line.trim()) continue;
    const header = /^# (\S+)(?: \[.*\])?$/.exec(line);
    if (header) { pkg = header[1]!.replace(/^\[([^\]]+)\]$/, "$1"); continue; }
    const diagnostic = /^(?:vet: )?([^:\r\n]+):\d+:(?:\d+:)? (.+)$/.exec(line);
    if (!pkg || !diagnostic) throw unusable();
    const finding = { pkg, file: diagnostic[1]!.replace(/^(?:\.\/|\/work\/)/, ""), message: diagnostic[2]!, count: 1 };
    const id = key(finding);
    const previous = findings.get(id);
    if (previous) previous.count++;
    else findings.set(id, finding);
  }
  if (result.exitCode !== 0 && !findings.size) throw unusable();
  return [...findings.values()];
}

export function newVetFindings(baseline: readonly VetFinding[], current: readonly VetFinding[]): string[] {
  const old = new Map(baseline.map((finding) => [key(finding), finding.count]));
  return current.flatMap((finding) => {
    const count = finding.count - (old.get(key(finding)) ?? 0);
    return count > 0 ? [oneLine(`${finding.pkg} ${finding.file}: ${finding.message}${count === 1 ? "" : ` (${count} new)`}`, 400)] : [];
  });
}
