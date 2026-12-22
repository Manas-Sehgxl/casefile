import type { ReportCase } from "./report-cases.ts";
import type { ReportEvidence } from "./report-data.ts";
import { facts, h, inlineCode, link, text } from "./report-html-values.ts";
import type { RuleClass } from "./report-html-values.ts";

function chart(evidence: ReportEvidence, ruleClass: RuleClass): string {
  const { columns, rows } = evidence;
  const tests = rows.map(({ sha, label, cell, verdict, window, remaining }) => {
    const cells = Array.from({ length: columns }, (_, i) => {
      const variant = i === cell ? verdict : window && i >= window[0] && i <= window[1] ? "candidate" : "out";
      return `<i class="cell ${h(variant)}"></i>`;
    });
    const tested = `<code title="${h(sha)}">${h(sha.slice(0, 7))}</code> · ${h(label)}`;
    return `<li><span class="bl">${tested}${cell === undefined ? " · Outside this range" : ""}</span>${cell === undefined ? "<span></span>" : `<span class="cells" aria-hidden="true">${cells.join("")}</span>`}<span class="left">${remaining === undefined ? "" : `${h(remaining)} left`}</span></li>`;
  });
  const releases = evidence.releases ? `<p class="lede">${h(evidence.releases)}</p>` : "";
  if (!tests.length) return releases;
  const key = [["candidate", "Still a suspect"], ["good", "Test passed: no bug yet"], ["bug", "Test failed: the bug is here"],
    ...(rows.some(({ verdict }) => verdict === "untestable") ? [["untestable", "Could not test"]] : [])];
  return `<figure aria-label="${h(evidence.chartLabel)}">${releases}
<ol class="bi ${ruleClass(`--columns:${columns.toFixed(0)}`)}">${tests.join("")}</ol>
<ul class="bkey">${key.map(([kind, label]) => `<li><i class="cell ${kind}" aria-hidden="true"></i>${label}</li>`).join("")}</ul>
<figcaption class="note">Each row is one test.${evidence.grouping ? ` ${h(evidence.grouping)}` : ""}</figcaption></figure>`;
}

function failurePreview(line: string): string {
  if (line.length <= 100) return line;
  const preview = line.slice(0, 101);
  let end = preview.length;
  while (end > 0 && preview.charAt(end - 1).trim()) end--;
  const prefix = preview.slice(0, end).trimEnd();
  return prefix ? `${prefix}…` : "See the full failure below.";
}

function failingTest({ failure, source }: ReportCase): string {
  if (!failure && !source) return "";
  const preview = failure && failurePreview(failure.line);
  const line = failure && preview ? `<p><code>${text(failure.test)}</code></p><p class="failure"><code>${text(preview)}</code></p>` : "";
  const full = failure && preview !== failure.line ? `<pre class="failure"><code>${h(failure.line)}</code></pre>` : "";
  return `<div class="test"><h3>Failing test</h3>${line}${source || full ? `<details><summary>See the test</summary>${full}${source ? `<pre dir="ltr"><code>${h(source)}</code></pre>` : ""}</details>` : ""}</div>`;
}

export function renderStory(evidence: ReportEvidence, ruleClass: RuleClass): string {
  const row = evidence.case;
  const culprit = row.culprit!;
  return `<section class="story" aria-labelledby="evidence"><div><p class="kick">Guilty commit · ${text(row.id)}</p><h2 id="evidence">${h(evidence.heading)}</h2>${chart(evidence, ruleClass)}${failingTest(row)}</div>
${facts([
    ["Commit", link(`<code>${h(culprit.sha.slice(0, 7))}</code>`, culprit.url)],
    ...(culprit.subject ? [["Subject", inlineCode(culprit.subject)] as const] : []),
    ...(culprit.date ? [["Committed", h(culprit.date)] as const] : []),
    ["Library", inlineCode(row.library)], ["Case", link(h(row.id), `#${row.id}`)],
    ...(row.actual ? [["Effect", inlineCode(row.actual)] as const] : []),
    ["Fix", row.pr?.open ? link("Ready for your review", row.pr.url) : inlineCode(row.status)],
  ], "facts")}</section>`;
}
