import type { ReportPatch } from "./report-patch.ts";
import { h } from "./report-html-values.ts";

interface PatchRow { kind: "file" | "hunk" | "add" | "del" | "ctx"; text: string }

function hunkLabel(header: string): string {
  const first = header.indexOf("@@");
  const second = header.indexOf("@@", first + 2);
  if (first !== 0 || second < 0) return header;
  const ranges = header.slice(2, second).trimEnd();
  const plus = ranges.indexOf(" +");
  if (!ranges.startsWith(" -") || plus < 0) return header;
  const validRange = (range: string): boolean => {
    const comma = range.indexOf(",");
    const line = comma < 0 ? range : range.slice(0, comma);
    const count = comma < 0 ? undefined : range.slice(comma + 1);
    return line.length > 0 && [...line].every((digit) => digit >= "0" && digit <= "9")
      && (count === undefined || count.length > 0 && [...count].every((digit) => digit >= "0" && digit <= "9"));
  };
  const oldRange = ranges.slice(2, plus);
  const newRange = ranges.slice(plus + 2);
  if (!validRange(oldRange) || !validRange(newRange)) return header;
  const suffix = header.slice(second + 2);
  if (suffix && !suffix.startsWith(" ")) return header;
  return `line ${newRange.split(",", 1)[0]}  ${suffix.startsWith(" ") ? suffix.slice(1) : suffix}`;
}

function patchRows(patch: ReportPatch): PatchRow[] {
  return patch.files.flatMap((file) => [
    { kind: "file" as const, text: file.path },
    ...file.hunks.flatMap((hunk) => [
      { kind: "hunk" as const, text: hunkLabel(hunk.header) },
      ...hunk.lines.map(({ kind, text }) => ({ kind, text: `${kind === "add" ? "+" : kind === "del" ? "−" : " "} ${text}` })),
    ]),
  ]);
}

export function patchWords(patch: ReportPatch): Set<string> {
  const words = new Set<string>();
  for (const file of patch.files) for (const hunk of file.hunks) for (const line of hunk.lines) {
    for (const match of line.text.matchAll(/"([A-Za-z][\w-]{2,})"/gu)) words.add(match[1]!);
  }
  return words;
}

export function addedPatchWords(patch: ReportPatch): Set<string> {
  const words = new Set<string>();
  for (const file of patch.files) for (const hunk of file.hunks) for (const line of hunk.lines) {
    if (line.kind !== "add") continue;
    for (const match of line.text.matchAll(/"([A-Za-z][\w-]{2,})"/gu)) words.add(match[1]!);
  }
  return words;
}

function patchLine(row: PatchRow, words: ReadonlySet<string>, mark?: "bad" | "good"): string {
  let content = h(row.text);
  if (row.kind === "add" && mark) for (const word of words) {
    content = content.replaceAll(`&quot;${word}&quot;`, `<mark class="${mark}">&quot;${word}&quot;</mark>`);
  }
  return `<span class="l ${row.kind}">${content || " "}</span>`;
}

export function renderPatch(patch: ReportPatch, cap: number, words: ReadonlySet<string> = new Set(), mark?: "bad" | "good"): string {
  const rows = patchRows(patch);
  if (!rows.length) return "";
  const visible = rows.slice(0, cap);
  const rest = rows.length - visible.length;
  const added = `<b class="plus">+${patch.added}</b>`;
  const removed = `<b class="minus">−${patch.removed}</b>`;
  const hidden = patch.hiddenHunks ? ` ${patch.hiddenHunks} ${patch.hiddenHunks === 1 ? "change" : "changes"} to comments not shown.` : "";
  const omitted = patch.omittedLines ? ` ${patch.omittedLines} more changed lines were not saved.` : "";
  return `<pre class="diff"><code>${visible.map((row) => patchLine(row, words, mark)).join("")}</code></pre>${rest ? `<p class="note">${rest} more lines are in the pull request.</p>` : ""}<p class="size">${added} ${removed} lines, tests not counted.${hidden}${omitted}</p>`;
}
