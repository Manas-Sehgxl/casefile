import { scoreResults } from "./score-data.ts";
import type { Score, ScoreCase } from "./score-data.ts";
import type { Check } from "./score-checks.ts";

const caveats = "The maintainers’ fixes are public. The crew’s test environment had no network access during the night. Some reports suggested a fix themselves (hint: true). A model may have seen older code during its training.";
const columns = ["Case", "Result", "A: maintainer tests on crew fix", "B: crew reproduction on maintainer fix", "Crew reproduction on crew fix", "Culprit ancestor of fix", "Reproduction on culprit’s parent", "Hint"];

function label(check?: Check): string {
  return check ? `${check.kind}${check.reason ? `: ${check.reason}` : ""}` : "Not checked";
}

function cells(row: ScoreCase): string[] {
  const { culprit } = row;
  const ancestor = culprit?.ancestor === undefined ? culprit?.ancestorReason ?? "Not checked" : culprit.ancestor ? "Yes" : "No";
  return [row.case, [row.result, row.reason, row.note, row.outcome && `Crew outcome: ${row.outcome}`].filter(Boolean).join(" · "),
    label(row.a), label(row.b), label(row.crewReproOnFix), ancestor, label(culprit?.reproduction), row.hint ? "Yes" : "No"];
}

function counts(score: Score): string[] {
  const count = (label: string, n: number) => `${label}: ${n} of ${score.total} cases${score.total ? ` (${Math.floor(100 * n / score.total)}%)` : ""}`;
  return [`Total: ${score.total} cases`, ...scoreResults.map((result) => count(result, score.counts[result])),
    count("Crew errors (included above)", score.errors), count("Reports with a hint (included above)", score.hinted)];
}

export function renderScoreMarkdown(score: Score, escape: (value: string) => string): string {
  const tableRow = (row: string[]) => `| ${row.map(escape).join(" | ")} |`;
  return ["## How often was the crew right?", counts(score).map((line) => `- ${escape(line)}`).join("\n"),
    [tableRow(columns), tableRow(columns.map(() => "---")), ...score.cases.map((row) => tableRow(cells(row)))].join("\n"),
    escape(caveats)].join("\n\n");
}

export function renderScoreHtml(score: Score, escape: (value: string) => string): string {
  const row = (tag: "th" | "td", values: string[]) => `<tr>${values.map((value) => `<${tag}>${escape(value)}</${tag}>`).join("")}</tr>`;
  return `<section class="pad rule" aria-labelledby="score"><h2 id="score">How often was the crew right?</h2>
<ul>${counts(score).map((line) => `<li>${escape(line)}</li>`).join("")}</ul>
<div style="overflow-x:auto"><table><thead>${row("th", columns)}</thead><tbody>${score.cases.map((entry) => row("td", cells(entry))).join("")}</tbody></table></div>
<p>${escape(caveats)}</p></section>`;
}
