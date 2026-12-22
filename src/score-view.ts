import { scoreResults } from "./score-data.ts";
import type { Score, ScoreCase, ScoreResult } from "./score-data.ts";
import type { Check } from "./score-checks.ts";
import type { ReportCase } from "./report-cases.ts";
import { caseGroup, caseGroupLabel, groupLabels, shape } from "./report-shapes.ts";
import type { Group } from "./report-shapes.ts";
import { reportDateTime } from "./report-time.ts";

const caveats = "The maintainers’ fixes are public. The crew’s test environment had no network access during the night. Some reports suggested a fix themselves (hint: true). A model may have seen older code during its training.";
const columns = ["Case", "Result", "A: maintainer tests on crew fix", "B: crew reproduction on maintainer fix", "Crew reproduction on crew fix", "Culprit ancestor of fix", "Reproduction on culprit’s parent", "Hint"];

export function resultLabel(result: ScoreResult): string {
  switch (result) {
    case "matches": return groupLabels.match;
    case "fixes the report, differs from the maintainers": return groupLabels.more;
    case "cannot compare": return groupLabels.nocmp;
    case "wrong": return groupLabels.wrong;
    case "no fix": return groupLabels.gate;
    case "right to decline": return "Right to decline";
    case "should have declined": return "Should have declined";
  }
}

function actionReason(row: ScoreCase): string | undefined {
  if (row.reason || row.result !== "wrong") return row.reason;
  if (row.b?.kind === "fail") return "the crew's test fails on the maintainers' fix";
  if (row.a?.kind === "fail") return "the maintainers' tests fail on the crew's fix";
}

export function actionScores(score?: Score): ReadonlyMap<string, string> {
  return new Map(score?.cases.map((row) => {
    const reason = actionReason(row);
    const status = row.result === "wrong" ? "Check first" : resultLabel(row.result);
    return [row.case, `${status}${reason ? `: ${reason}` : ""}`];
  }));
}

function label(check?: Check): string {
  return check ? `${check.kind}${check.reason ? `: ${check.reason}` : ""}` : "Not checked";
}

function ancestorLabel(culprit: ScoreCase["culprit"]): string {
  if (culprit?.ancestor === undefined) return culprit?.ancestorReason ?? "Not checked";
  return culprit.ancestor ? "Yes" : "No";
}

function cells(row: ScoreCase, hints?: ReadonlySet<string>): string[] {
  const { culprit } = row;
  const hint = hints?.has(row.case);
  return [row.case, [resultLabel(row.result), row.reason, row.note, row.outcome && `Crew outcome: ${row.outcome}`].filter(Boolean).join(" · "),
    label(row.a), label(row.b), label(row.crewReproOnFix), ancestorLabel(culprit), label(culprit?.reproduction), hint === undefined ? "Not opened" : hint ? "Yes" : "No"];
}

function counts(score: Score, hints?: ReadonlySet<string>, includeHints = true): string[] {
  const count = (label: string, n: number) => `${label}: ${n} of ${score.total} cases${score.total ? ` (${Math.floor(100 * n / score.total)}%)` : ""}`;
  const hinted = hints?.size ?? 0;
  return [`Total: ${score.total} cases`, ...scoreResults.map((result) => count(resultLabel(result), score.counts[result])),
    count("Crew errors (included above)", score.errors), ...(includeHints ? [count("Reports with a hint (included above)", hinted)] : [])];
}

function sealNote(score: Score): string {
  if (!score.sealed || !score.sealed.verified) return "This night was not pre-registered.";
  const { commitment, sealedAt, beforeFirstEvent } = score.sealed;
  const heading = beforeFirstEvent ? "Rules sealed before the night" : "Seal time not before the first event (or first event time unavailable)";
  return `${heading}: answer key fingerprint ${commitment.slice(0, 12)} published ${reportDateTime(sealedAt)}; opened after the night; fingerprint matches.`;
}

export function renderScoreMarkdown(score: Score, escape: (value: string, context?: "cell") => string, hints?: ReadonlySet<string>): string {
  const tableRow = (row: string[]) => `| ${row.map((value) => escape(value, "cell")).join(" | ")} |`;
  return ["## How often was the crew right?", escape(sealNote(score)), counts(score, hints, Boolean(hints)).map((line) => `- ${escape(line)}`).join("\n"),
    [tableRow(columns), `|${" --- |".repeat(columns.length)}`, ...score.cases.map((row) => tableRow(cells(row, hints)))].join("\n"),
    escape(caveats)].join("\n\n");
}

const htmlColumns = ["Case", "Result", "Maintainers’ test on the crew’s fix", "Crew’s test on the maintainers’ fix", "Guilty commit"];

const scoreRank: Partial<Record<Group, number>> = { wrong: 0, more: 1, match: 2, nocmp: 3, gate: 4, thin: 5, refused: 6 };

function checkLabel(check?: Check): string {
  if (check?.kind === "pass") return "Passes";
  if (check?.kind === "fail") return "Fails";
  if (check?.kind === "cannot compare" && check.reason?.includes("Go build failed")) return "Doesn’t build";
  if (check?.reason === "No usable saved crew reproduction.") return "No crew test";
  return "Not run";
}

function scoreDetails(entry: ScoreCase, result: string, escape: (value: string) => string, hints?: ReadonlySet<string>): string {
  const { culprit } = entry;
  const original = resultLabel(entry.result);
  const history = culprit ? [`Ancestor of fix: ${ancestorLabel(culprit)}`, `Reproduction on culprit’s parent: ${label(culprit.reproduction)}`] : [];
  const lines = [result !== original && `Score: ${original}`, entry.reason, entry.note, entry.outcome && `Crew outcome: ${entry.outcome}`,
    `A: ${label(entry.a)}`, `B: ${label(entry.b)}`, `Crew reproduction on crew fix: ${label(entry.crewReproOnFix)}`,
    ...history, ...(hints ? [`Hint: ${hints.has(entry.case) ? "Yes" : "No"}`] : [])];
  return `<details><summary>Details</summary><ul>${lines.filter((line): line is string => !!line).map((line) => `<li>${escape(line)}</li>`).join("")}</ul></details>`;
}

function scoreRow(entry: ScoreCase, group: Group, escape: (value: string) => string, report?: ReportCase, hints?: ReadonlySet<string>): string {
  const check = (value?: Check) => `<td${value?.kind === "fail" ? ' class="bad"' : ""}>${escape(checkLabel(value))}</td>`;
  const result = group === "refused" && report ? caseGroupLabel(report, group)
    : group === "thin" && entry.result === "no fix" ? "Declined, but it was fixable" : resultLabel(entry.result);
  const culprit = entry.culprit;
  const sha = culprit?.sha ?? report?.culprit?.sha;
  const confirmed = culprit?.ancestor && culprit.reproduction?.kind === "pass" ? " confirmed" : "";
  return `<tbody><tr><th scope="row" class="cid">${escape(entry.case)}</th><td><span class="res">${shape(group)}${escape(result)}</span></td>
${check(entry.a)}${check(entry.b)}<td class="guilty">${sha ? `<code>${escape(sha.slice(0, 7))}</code>${confirmed}` : "—"}</td></tr>
<tr><td class="score-details" colspan="5">${scoreDetails(entry, result, escape, hints)}</td></tr></tbody>`;
}

export function renderScoreDetails(score: Score, escape: (value: string) => string, reports: ReadonlyMap<string, ReportCase>, hints?: ReadonlySet<string>): string {
  const headings = htmlColumns.map((value) => `<th scope="col">${escape(value)}</th>`).join("");
  const rows = score.cases.map((entry) => {
    const report = reports.get(entry.case);
    const group = caseGroup(report ?? entry, entry.result);
    return { entry, report, group };
  }).sort((a, b) => (scoreRank[a.group] ?? 7) - (scoreRank[b.group] ?? 7));
  const summary = counts(score, hints, Boolean(hints));
  return `<p class="seal">${escape(sealNote(score))}</p><div class="score-table" role="region" aria-label="Score table" tabindex="0"><table><thead><tr>${headings}</tr></thead>${rows.map(({ entry, report, group }) => scoreRow(entry, group, escape, report, hints)).join("")}</table></div>
<ul class="note">${summary.map((line) => `<li>${escape(line)}</li>`).join("")}</ul><p class="note">${escape(caveats)}</p>`;
}
