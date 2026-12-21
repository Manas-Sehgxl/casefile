import { createHash } from "node:crypto";
import { beetle, coldLettering, reportStyle, tear } from "./report-art.ts";
import type { ReportCase } from "./report-cases.ts";
import type { ReportData, ReportEvidence } from "./report-data.ts";
import { reportFonts } from "./report-fonts.ts";
import { duration } from "./report-time.ts";
import { actionScores, renderScoreHtml, unscoredReviewNote } from "./score-view.ts";
import type { Outcome } from "./case-state.ts";
import { modelLabel, refusalMessage } from "./model-choice.ts";
import { sbarLines } from "./report-sbar.ts";
import type { ScoreCase } from "./score-data.ts";

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const h = (value: string | number): string => String(value).replace(/[&<>"']/g, (char) => entities[char]!);
const paras = (lines: readonly string[]) => lines.map((line) => `<p>${h(line)}</p>`).join("");
const text = (value: string) => `<bdi>${h(value)}</bdi>`;
const link = (label: string, url?: string) => url ? `<a href="${h(url)}">${label}</a>` : label;

function facts(rows: (readonly [string, string])[], className: string): string {
  return `<dl class="${className}">${rows.map(([label, value]) => className === "facts"
    ? `<div><dt>${h(label)}</dt><dd>${value}</dd></div>` : `<dt>${h(label)}</dt><dd>${value}</dd>`).join("")}</dl>`;
}

type RuleClass = (declarations: string) => string;

function chart(evidence: ReportEvidence, ruleClass: RuleClass): string {
  const { columns, rows } = evidence;
  const tests = rows.map(({ sha, label, cell, verdict, window, remaining }) => {
    const cells = Array.from({ length: columns }, (_, i) => {
      const variant = i === cell ? verdict : window && i >= window[0] && i <= window[1] ? "candidate" : "";
      return `<span class="cell ${h(variant)}"></span>`;
    });
    const tested = `<code title="${h(sha)}">${h(sha.slice(0, 7))}</code> · ${h(label)}`;
    const description = remaining === undefined ? tested : `<span title="${h(`${sha.slice(0, 7)} · ${label}`)}">${h(remaining)} left</span> <span class="sr">· ${tested}</span>`;
    return `<li><span>${description}${cell === undefined ? " · Outside this range" : ""}</span>${cell === undefined ? "" : `<span class="cells" aria-hidden="true">${cells.join("")}</span>`}</li>`;
  });
  const releases = evidence.releases ? `<p class="releases">${h(evidence.releases)}</p>` : "";
  if (!tests.length) return releases;
  return `<figure aria-label="${h(evidence.chartLabel)}">${releases}
<ol class="bi ${ruleClass(`--columns:${columns.toFixed(0)}`)}">${tests.join("")}</ol>
<figcaption>${h(evidence.caption)}${evidence.grouping ? ` ${h(evidence.grouping)}` : ""}</figcaption></figure>`;
}

function failureLine(line: string): { preview: string; cut: boolean } {
  if (line.length <= 100) return { preview: line, cut: false };
  let position = 100;
  while (position >= 0 && /\S/u.test(line[position]!)) position--;
  while (position >= 0 && /\s/u.test(line[position]!)) position--;
  return { preview: position >= 0 && position < 100 ? `${line.slice(0, position + 1)}…` : "See the full failure below.", cut: true };
}

function failingTest({ failure, source }: ReportCase): string {
  if (!failure && !source) return "";
  const line = failure && failureLine(failure.line);
  const preview = failure && line ? `<p><code>${text(failure.test)}</code></p><p class="failure"><code>${text(line.preview)}</code></p>` : "";
  const full = line?.cut && failure ? `<pre class="failure"><code>${h(failure.line)}</code></pre>` : "";
  return `<div class="test"><h3>Failing test</h3>${preview}${source || full ? `<details><summary>See the test</summary>${full}${source ? `<pre dir="ltr"><code>${h(source)}</code></pre>` : ""}</details>` : ""}</div>`;
}

function evidenceSection(evidence: ReportEvidence, ruleClass: RuleClass): string {
  const row = evidence.case;
  const culprit = row.culprit!;
  return `<section class="ev" aria-labelledby="evidence"><div class="x"><div class="pad evidence-main"><div><h2 id="evidence">${h(evidence.heading)}</h2>${chart(evidence, ruleClass)}</div>${failingTest(row)}</div>
<div><div class="mug">${beetle(h(culprit.sha.slice(0, 7)), h(evidence.beetleLabel))}</div><div class="pad evidence-facts">${facts([
    ["Case", `<a href="#${h(row.id)}">${h(row.id)}</a>`], ["Commit", link(`<code>${h(culprit.sha.slice(0, 7))}</code>`, culprit.url)],
    ...(culprit.subject ? [["Subject", text(culprit.subject)] as const] : []),
    ...(culprit.date ? [["Committed", h(culprit.date)] as const] : []),
    ...(row.actual ? [["Effect", `<span class="effect" title="${h(row.actual)}">${text(row.actual)}</span>`] as const] : []),
    ["Fix", row.pr?.open ? link("Ready for your review", row.pr.url) : h(row.status)],
  ], "facts")}</div></div></div></section>`;
}

function needs({ actions, score }: ReportData): string {
  if (!actions.length) return "";
  const scores = actionScores(score);
  const rows = actions.map(({ id, label, url }) => {
    const result = scores.get(id);
    return `<li><b>${h(id)}</b><a href="${url ? h(url) : `#${h(id)}`}">${h(label)} <span class="sr">for ${h(id)}</span></a>${result ? `<span> · ${h(result)}</span>` : ""}</li>`;
  });
  return `<section class="rule" aria-labelledby="needs"><div class="pad"><h2 id="needs">Needs you</h2>${score ? "" : `<p>${h(unscoredReviewNote)}</p>`}</div>
<ul class="three">${rows.join("")}</ul></section>`;
}

const outcomes: Record<Outcome, string> = { fixed: "Fixed", fix_failed: "Not fixed", fix_unchecked: "Passed local checks",
  gate_unavailable: "SonarQube result unknown", not_reproduced: "Couldn’t reproduce", cannot_tell: "Too few details",
  reproduction_disputed: "Disputed", error: "Error" };
const percent = (value: number) => `${value.toFixed(4)}%`;

function timeline({ timeline: t, cold, solved }: ReportData, ruleClass: RuleClass): string {
  const cases = [...cold, ...solved];
  if (!cases.length && !t.idle.length && !t.marks.length) return "";
  const position = (left: number) => ruleClass(`left:${percent(left)}`);
  const ticks = t.ticks.map(({ left, label }) => `<span class="${position(left)}">${h(label)}</span>`).join("");
  const guides = t.ticks.map(({ left }) => `<i class="guide ${position(left)}"></i>`).join("");
  const plot = (label: string, outcome: string, marks: string) => `<li><span class="meta">${label}</span><div class="track">${guides}${marks}</div><span class="short">${h(outcome)}</span></li>`;
  const bars = (entries: typeof t.idle, kind: string) => entries.map(({ left, width, label }) => `<span class="bar ${kind} ${ruleClass(`left:${percent(left)};width:${percent(width)}`)}" title="${h(label)}"><span class="sr">${h(label)}</span></span>`).join("");
  const byId = new Map(cases.map((row) => [row.id, row]));
  const ordered = [...new Set([...t.cases.keys(), ...byId.keys()])];
  const rows = ordered.map((id) => {
    const outcome = byId.get(id)?.outcome;
    return plot(`<a href="#${h(id)}">${h(id)}</a>`, outcome && Object.hasOwn(outcomes, outcome) ? outcomes[outcome] : "Outcome unknown",
      bars(t.cases.get(id) ?? [], outcome === "fixed" ? "" : "unfixed"));
  });
  if (t.idle.length) rows.push(plot("Waiting", duration(t.waiting), bars(t.idle, "waiting")));
  const markers = t.marks.map(({ left, label, kind }) => `<span class="mark ${kind} ${position(left)}" title="${h(label)}" aria-hidden="true"></span>`).join("");
  if (markers) rows.push(plot("Stops and restarts", "", markers));
  return `<section class="rule pad night" aria-labelledby="timeline"><h2 id="timeline">The night, hour by hour</h2><p class="muted">Local time · ${h(t.zone)}</p>
<ol class="timeline"><li class="ticks"><span></span><div class="track">${ticks}</div></li>${rows.join("")}</ol>${t.marks.length ? `<p class="spaced markers">${t.marks.map(({ label, kind }) => `<span><i class="key ${kind}" aria-hidden="true"></i>${h(label)}</span>`).join("")}</p>` : ""}</section>`;
}

function reason(row: ReportCase): string {
  return row.reason ? `<p class="spaced">${text(row.reason)}</p>` : "";
}

function modelDetails(row: ReportCase, mixedModels?: boolean): string[] {
  return [...(mixedModels ? [`Model: ${modelLabel(row.model)}`] : []),
    ...(row.titleRefused ? [`Reporter: ${refusalMessage(row.model)}`] : [])];
}

function handover(row: ReportCase, scores: ReadonlyMap<string, ScoreCase>): string {
  return facts(sbarLines(row, scores.get(row.id)).map(([label, value]) => [label, text(value)]), "sbar");
}

function coldCases(cases: readonly ReportCase[], scores: ReadonlyMap<string, ScoreCase>, mixedModels?: boolean): string {
  if (!cases.length) return "";
  return `${tear("into-dark")}<section class="dark" aria-labelledby="cold"><div class="in side">
<div><h2 id="cold" class="sr">Cold cases</h2>${coldLettering()}</div><div class="rows">${cases.map((row) => `<article id="${h(row.id)}"><div><small class="meta">${h(row.id)}</small>${row.title ? `<h3>${text(row.title)}</h3>` : ""}</div>
<div><p><strong>${h(row.status)}</strong></p>${reason(row)}${paras(modelDetails(row, mixedModels))}<p>${h(row.historyStatus)}</p>${handover(row, scores)}</div></article>`).join("")}</div></div></section>${tear("into-paper")}`;
}

function solvedCases(cases: readonly ReportCase[], scores: ReadonlyMap<string, ScoreCase>, mixedModels?: boolean): string {
  if (!cases.length) return "";
  return `<section class="solved rule" aria-labelledby="solved"><div class="pad"><h2 id="solved">Solved</h2></div>
${cases.map((row, i) => `<details id="${h(row.id)}"${i === 0 ? " open" : ""}><summary class="case"><span class="meta">${h(row.id)}</span><strong>${text(row.title)}</strong><span class="meta">${h(row.culprit?.sha.slice(0, 7) ?? "")}</span></summary>
${facts([["Fix", h(row.status)],
    ...(row.fixedGateFinding ? [["SonarQube", h(row.fixedGateFinding)] as const] : []),
    ...(row.historyStatus ? [["History", h(row.historyStatus)] as const] : []),
    ...(row.plainTitle && row.plainTitle !== row.title ? [["Report", text(row.plainTitle)] as const] : []),
    ...(row.pr ? [["Pull request", link("Open on GitHub", row.pr.url)] as const] : []),
  ], "case-facts")}${paras(modelDetails(row, mixedModels))}${handover(row, scores)}</details>`).join("")}</section>`;
}

export function renderReportHtml(data: ReportData): string {
  const rules = new Map<string, string>();
  const ruleClass: RuleClass = (declarations) => {
    const existing = rules.get(declarations);
    if (existing) return existing;
    const name = `layout-${rules.size}`;
    rules.set(declarations, name);
    return name;
  };
  const scores = new Map(data.score?.cases.map((row) => [row.case, row]));
  const cases = `${coldCases(data.cold, scores, data.mixedModels)}<div class="x end">${solvedCases(data.solved, scores, data.mixedModels)}`;
  const evidence = data.evidence ? evidenceSection(data.evidence, ruleClass) : "";
  const nightTimeline = timeline(data, ruleClass);
  const supervision = data.supervision?.length ? `<section class="rule pad" aria-labelledby="supervision"><h2 id="supervision">Supervisor and night restarts</h2>${paras(data.supervision)}</section>` : "";
  const layout = Array.from(rules, ([declarations, name]) => `.${name}{${declarations}}`).join("\n");
  const style = `${reportFonts()}${reportStyle}${layout}`;
  const hash = createHash("sha256").update(style, "utf8").digest("base64");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${hash}'; font-src data:; base-uri 'none'; form-action 'none'">
<title>${h(data.headline)} · Casefile</title><style>${style}</style></head><body><main>
<div class="x"><header class="hd"><div class="pad"><h1>${h(data.headline)}</h1></div>${data.date || data.intro.length ? `<div class="pad"><div class="lead">${paras(data.intro)}</div><p class="when">${h(data.date)}</p></div>` : ""}</header></div>
${evidence}<div class="x">${needs(data)}${nightTimeline}${supervision}</div>
${cases}${data.score ? renderScoreHtml(data.score, h) : ""}<footer class="pad rule ft">${paras([...data.closing, ...data.notes])}</footer></div>
</main></body></html>\n`;
}
