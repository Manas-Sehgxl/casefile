import { createHash } from "node:crypto";
import type { ReportData } from "./report-data.ts";
import { reportFonts } from "./report-fonts.ts";
import { h } from "./report-html-values.ts";
import type { RuleClass } from "./report-html-values.ts";
import { reportHeadline } from "./report-outcomes.ts";
import { renderPoster } from "./report-poster.ts";
import { caseGroup } from "./report-shapes.ts";
import { renderFirstCase, renderNoFix, renderRecords, renderReviewList } from "./report-morning.ts";
import { renderReportScore } from "./report-score.ts";
import { renderStory } from "./report-story.ts";
import { reportStyle } from "./report-style.ts";
import { renderTimeline } from "./report-timeline.ts";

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
  const reports = new Map([...data.solved, ...data.cold].map((row) => [row.id, row]));
  const order = data.caseOrder ?? data.actions.map(({ id }) => id);
  const cases = [...new Set([...order, ...reports.keys()])].flatMap((id) => {
    const row = reports.get(id);
    return row ? [{ row, group: caseGroup(row, scores.get(id)?.result, Boolean(data.score)) }] : [];
  });
  const firstCase = renderFirstCase(data, cases, scores);
  const needs = renderReviewList(data, cases, scores, ruleClass);
  const evidence = data.evidence ? renderStory(data.evidence, ruleClass) : "";
  const timeline = renderTimeline(data, cases, ruleClass);
  const score = renderReportScore(data, cases, reports);
  const noFix = renderNoFix(data, cases, scores);
  const records = renderRecords(data);
  const poster = renderPoster(data, cases, ruleClass, scores);
  const style = `${reportFonts()}${reportStyle}${Array.from(rules, ([declarations, name]) => `.${name}{${declarations}}`).join("\n")}`;
  const hash = createHash("sha256").update(style, "utf8").digest("base64");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${hash}'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<title>${h(reportHeadline(data))} · Casefile</title><style>${style}</style></head><body><main>
${poster}${firstCase}${needs}${evidence}${timeline}${score}${noFix}${records}
</main></body></html>\n`;
}
