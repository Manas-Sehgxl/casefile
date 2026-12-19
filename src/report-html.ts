import { beetle, coldLettering, reportStyle, tear } from "./report-art.ts";
import type { ReportCase } from "./report-cases.ts";
import type { ReportAction, ReportData, ReportEvidence } from "./report-data.ts";
import type { ReportTimeline } from "./report-time.ts";

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const h = (value: string | number): string => String(value).replace(/[&<>"']/g, (char) => entities[char]!);
const paras = (lines: readonly string[]) => lines.map((line) => `<p>${h(line)}</p>`).join("");
const text = (value: string | undefined, fallback: string) => `<bdi>${h(value ?? fallback)}</bdi>`;

function facts(rows: (readonly [string, string])[], className: string): string {
  return `<dl class="${className}">${rows.map(([label, value]) => className === "facts"
    ? `<div><dt>${h(label)}</dt><dd>${value}</dd></div>` : `<dt>${h(label)}</dt><dd>${value}</dd>`).join("")}</dl>`;
}

function chart(evidence: ReportEvidence): string {
  const { columns, rows } = evidence;
  const tests = rows.map(({ sha, label, cell, verdict, window }) => {
    const cells = Array.from({ length: columns }, (_, i) => {
      const variant = i === cell ? verdict : window && i >= window[0] && i <= window[1] ? "candidate" : "";
      return `<span class="cell ${h(variant)}"></span>`;
    });
    return `<li><span><code title="${h(sha)}">${h(sha.slice(0, 7))}</code> · ${h(label)}${cell === undefined ? " · Outside this range" : ""}</span>${cell === undefined ? "" : `<span class="cells" aria-hidden="true">${cells.join("")}</span>`}</li>`;
  });
  return `<figure aria-label="${h(evidence.chartLabel)}"><figcaption class="sr">${h(evidence.chartLabel)}</figcaption>
${tests.length ? `<ol class="bi" style="--columns:${h(columns)}">${tests.join("")}</ol>` : "<p>History journal evidence is missing.</p>"}
<div class="spaced">${paras([evidence.caption, ...(evidence.grouping ? [evidence.grouping] : [])])}</div></figure>`;
}

function evidenceSection(evidence: ReportEvidence): string {
  const row = evidence.case;
  const culprit = row.culprit!;
  return `<section class="ev" aria-labelledby="evidence"><div class="x"><div class="pad"><h2 id="evidence">${h(evidence.heading)}</h2>${chart(evidence)}
<h3 class="spaced">Failing test</h3><p>${text(row.failure?.test, "Test name missing")}</p>
<p class="failure"><code>${text(row.failure?.line, "Failure line missing")}</code></p>
${row.source ? `<details class="spaced"><summary>Saved test source</summary><pre dir="ltr"><code>${h(row.source)}</code></pre></details>` : "<p>Test source is missing.</p>"}</div>
<div><div class="mug">${beetle(h(culprit.sha.slice(0, 7)), h(evidence.beetleLabel))}</div><div class="pad">${facts([
    ["Case", `<a href="#${h(row.id)}">${h(row.id)}</a>`], ["Commit", `<code>${h(culprit.sha)}</code>`],
    ["Subject", text(culprit.subject, "Commit subject missing")], ["Author date", text(culprit.date, "Commit date missing")],
    ["Effect", text(row.actual, "Reported effect missing")], ["Fix", h(row.status)],
  ], "facts")}</div></div></div></section>`;
}

function needs(actions: readonly ReportAction[]): string {
  return `<section class="rule" aria-labelledby="needs"><div class="pad"><h2 id="needs">Needs you</h2>${actions.length ? "" : "<p>No action was recorded.</p>"}</div>
${actions.length ? `<ul class="three">${actions.map(({ id, label, url }) => `<li><b>${h(id)}</b><a href="${url ? h(url) : `#${h(id)}`}">${h(label)} <span class="sr">for ${h(id)}</span></a></li>`).join("")}</ul>` : ""}</section>`;
}

function timeline(t: ReportTimeline): string {
  const hours = t.hours.map(({ label, segments }) => `<li><h3 class="meta">${h(label)}</h3>
<div class="bars" aria-hidden="true">${segments.map(({ mode, left, width }) => `<span class="bar ${h(mode)}" style="left:${h(left.toFixed(4))}%;width:${h(width.toFixed(4))}%"></span>`).join("")}</div>
<ul class="intervals">${segments.map(({ label }) => `<li>${h(label)}</li>`).join("")}</ul></li>`);
  return `<section class="duo rule" aria-labelledby="timeline"><div class="pad"><h2 id="timeline">The night, hour by hour</h2><div class="spaced muted">${paras([t.status, t.note])}</div></div>
<div class="pad">${hours.length ? `<ol class="hours">${hours.join("")}</ol>` : "<p>No timed intervals were recorded.</p>"}<div class="spaced">${paras(t.marks)}</div></div></section>`;
}

function reason(row: ReportCase): string {
  return row.reason ? `<p class="spaced"><bdi>${h(row.reason)}</bdi></p>` : row.outcome ? "<p>No further reason was recorded.</p>" : "";
}

function coldCases(cases: readonly ReportCase[]): string {
  if (!cases.length) return "";
  return `${tear("#e8eeeb", "#232a3b")}<section class="dark" aria-labelledby="cold"><div class="in side">
<div><h2 id="cold" class="sr">Cold cases</h2>${coldLettering()}</div><div class="rows">${cases.map((row) => `<article id="${h(row.id)}"><div><small class="meta">${h(row.id)}</small><h3><bdi>${h(row.title)}</bdi></h3></div>
<div><p><strong>${h(row.status)}</strong></p>${reason(row)}<p>${h(row.historyStatus)}</p></div></article>`).join("")}</div></div></section>${tear("#232a3b", "#e8eeeb")}`;
}

function solvedCases(cases: readonly ReportCase[]): string {
  return `<section class="solved" aria-labelledby="solved"><div class="pad"><h2 id="solved">Solved</h2>${cases.length ? "" : "<p>No fixes were recorded.</p>"}</div>
${cases.map((row, i) => `<details id="${h(row.id)}"${i === 0 ? " open" : ""}><summary class="case"><span class="meta">${h(row.id)}</span><strong><bdi>${h(row.title)}</bdi></strong><span class="meta">${h(row.culprit?.sha.slice(0, 7) ?? "No culprit recorded")}</span></summary>
${facts([["Fix", h(row.status)], ["History", h(row.historyStatus)], ["Report", text(row.plainTitle, "Original title missing")],
    ["Failure", text(row.failure?.line, "Failure line missing")], ["Pull request", row.pr ? `<a href="${h(row.pr.url)}">Open on GitHub</a>` : "Pull request missing"],
  ], "case-facts")}</details>`).join("")}</section>`;
}

export function renderReportHtml(data: ReportData): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${h(data.headline)} · Casefile</title><style>${reportStyle}</style></head><body><main>
<div class="x"><header class="hd"><div class="pad"><h1>${h(data.headline)}</h1></div><div class="pad"><div class="lead">${paras(data.intro)}</div><p class="when">${h(data.date)}</p>${paras(data.notes)}</div></header></div>
${data.evidence ? evidenceSection(data.evidence) : `<div class="x">${timeline(data.timeline)}</div>`}
<div class="x">${needs(data.actions)}${data.evidence ? timeline(data.timeline) : ""}</div>
${coldCases(data.cold)}<div class="x">${solvedCases(data.solved)}<footer class="pad rule ft">${paras(data.closing)}</footer></div>
</main></body></html>\n`;
}
