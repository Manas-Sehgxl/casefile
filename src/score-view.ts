import { scoreResults } from "./score-data.ts";
import type { Score, ScoreCase, ScoreResult } from "./score-data.ts";
import type { Check } from "./score-checks.ts";

const caveats = "The maintainers’ fixes are public. The crew’s test environment had no network access during the night. Some reports suggested a fix themselves (hint: true). A model may have seen older code during its training.";
const columns = ["Case", "Result", "A: maintainer tests on crew fix", "B: crew reproduction on maintainer fix", "Crew reproduction on crew fix", "Culprit ancestor of fix", "Reproduction on culprit’s parent", "Hint"];

export const unscoredReviewNote = "These fixes passed the crew's checks. Checks do not prove a fix is what the maintainers would do, so review each one.";

function resultLabel(result: ScoreResult): string {
  return result === "fixes the report, differs from the maintainers" ? "fixes the reported case; the maintainers' own test asks for more" : result;
}

function actionReason(row: ScoreCase): string | undefined {
  if (row.reason || row.result !== "wrong") return row.reason;
  if (row.b?.kind === "fail") return "the crew's test fails on the maintainers' fix";
  if (row.a?.kind === "fail") return "the maintainers' tests fail on the crew's fix";
}

export function actionScores(score?: Score): ReadonlyMap<string, string> {
  return new Map(score?.cases.map((row) => {
    const reason = actionReason(row);
    return [row.case, `scored ${resultLabel(row.result)}${reason ? `: ${reason}` : ""}`];
  }));
}

function label(check?: Check): string {
  return check ? `${check.kind}${check.reason ? `: ${check.reason}` : ""}` : "Not checked";
}

function cells(row: ScoreCase): string[] {
  const { culprit } = row;
  const ancestor = culprit?.ancestor === undefined ? culprit?.ancestorReason ?? "Not checked" : culprit.ancestor ? "Yes" : "No";
  return [row.case, [resultLabel(row.result), row.reason, row.note, row.outcome && `Crew outcome: ${row.outcome}`].filter(Boolean).join(" · "),
    label(row.a), label(row.b), label(row.crewReproOnFix), ancestor, label(culprit?.reproduction), row.hint ? "Yes" : "No"];
}

function counts(score: Score): string[] {
  const count = (label: string, n: number) => `${label}: ${n} of ${score.total} cases${score.total ? ` (${Math.floor(100 * n / score.total)}%)` : ""}`;
  return [`Total: ${score.total} cases`, ...scoreResults.map((result) => count(resultLabel(result), score.counts[result])),
    count("Crew errors (included above)", score.errors), count("Reports with a hint (included above)", score.hinted)];
}

function sealNote(score: Score): string {
  if (!score.sealed || !score.sealed.verified) return "This night was not pre-registered.";
  const { commitment, sealedAt, beforeFirstEvent } = score.sealed;
  const heading = beforeFirstEvent ? "Rules sealed before the night" : "Seal time not before the first event (or first event time unavailable)";
  return `${heading}: answer key fingerprint ${commitment.slice(0, 12)} published ${new Date(sealedAt).toLocaleString()}; opened after the night; fingerprint matches.`;
}

export function renderScoreMarkdown(score: Score, escape: (value: string, context?: "cell") => string): string {
  const tableRow = (row: string[]) => `| ${row.map((value) => escape(value, "cell")).join(" | ")} |`;
  return ["## How often was the crew right?", escape(sealNote(score)), counts(score).map((line) => `- ${escape(line)}`).join("\n"),
    [tableRow(columns), `|${" --- |".repeat(columns.length)}`, ...score.cases.map((row) => tableRow(cells(row)))].join("\n"),
    escape(caveats)].join("\n\n");
}

export function renderScoreHtml(score: Score, escape: (value: string) => string): string {
  const row = (tag: "th" | "td", values: string[]) => `<tr>${values.map((value) => `<${tag}>${escape(value)}</${tag}>`).join("")}</tr>`;
  return `<section class="pad rule" aria-labelledby="score"><h2 id="score">How often was the crew right?</h2>
<p>${escape(sealNote(score))}</p>
<ul>${counts(score).map((line) => `<li>${escape(line)}</li>`).join("")}</ul>
<div class="score-table"><table><thead>${row("th", columns)}</thead><tbody>${score.cases.map((entry) => row("td", cells(entry))).join("")}</tbody></table></div>
<p>${escape(caveats)}</p></section>`;
}
