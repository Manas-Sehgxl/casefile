import type { ReportCase } from "./report-cases.ts";
import type { ReportAction, ReportData } from "./report-data.ts";
import { actionScores, renderScoreMarkdown, unscoredReviewNote } from "./score-view.ts";
import { escapeMarkdown as md } from "./report-markdown.ts";
import { duration } from "./report-time.ts";
import { modelLabel, refusalMessage } from "./model-choice.ts";
import { buildSbar, gateRejected, sbarLines } from "./report-sbar.ts";
import type { ScoreCase, ScoreResult } from "./score-data.ts";

const paragraph = (value: string): string => md(value.replace(/\s+/g, (space) => /[\r\n]/.test(space) ? "\n" : space)).replaceAll("\n", "\n> ");
const oneLine = (value: string): string => value.replace(/\s+/gu, " ").trim();
const bullet = (lines: readonly string[]) => lines.map((line) => `- ${md(oneLine(line))}`).join("\n");

function action({ id, label, url }: ReportAction, score?: string): string {
  const link = url ? `[${md(label)}](${url})` : md(label);
  return `- ${md(id)}: ${link}${score ? ` · ${md(oneLine(score))}` : ""}`;
}

function needs({ actions, score }: ReportData): string[] {
  if (!actions.length) return [];
  const scores = actionScores(score);
  return ["## Needs you", score ? "" : unscoredReviewNote, actions.map((row) => action(row, scores.get(row.id))).join("\n")];
}

function code(value: string): string {
  const runs = value.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(2, ...runs.map((run) => run.length)) + 1);
  return `${fence}\n${value}\n${fence}`;
}

function caseText(row: ReportCase, scores: ReadonlyMap<string, ScoreCase>, mixedModels?: boolean): string {
  const handover = sbarLines(row, scores.get(row.id)).map(([label, value]) => `- **${label}:** ${md(value)}`).join("\n");
  return [`### ${md(`${row.id}${row.title ? ` · ${row.title}` : ""}`, "heading")}`, md(row.status),
    mixedModels ? md(`Model: ${modelLabel(row.model)}`) : "",
    row.titleRefused ? md(`Reporter: ${refusalMessage(row.model)}`) : "",
    row.reason ? `> ${paragraph(row.reason)}` : "", md(row.fixedGateFinding ?? ""), md(row.historyStatus), row.pr ? `[Pull request](${row.pr.url})` : "",
    row.outcome === "fixed" && row.failure ? code(row.failure.line) : "", handover,
  ].filter(Boolean).join("\n\n");
}

export function renderReportMarkdown(data: ReportData): string {
  const scores = new Map(data.score?.cases.map((row) => [row.case, row]));
  const t = data.timeline;
  const e = data.evidence;
  const evidence = e && [`## ${md(e.heading, "heading")}`, md(e.releases ?? ""),
    bullet(e.rows.map(({ sha, label, cell, remaining }) => `${remaining === undefined ? "" : `${remaining} left · `}${sha.slice(0, 7)}: ${label}${cell === undefined ? " · Outside this range" : ""}`)),
    md(e.grouping ?? ""), `### ${md(e.case.id)}`, commitFacts(e.case),
    e.case.failure ? `### Failing test\n\n${md(e.case.failure.test)}\n\n${code(e.case.failure.line)}` : "",
    e.case.source ? `### See the test\n\n${code(e.case.source)}` : "",
  ].filter(Boolean).join("\n\n");
  return [`# ${md(data.headline, "heading")}`, md(data.date), ...data.intro.map((line) => md(line)), evidence,
    ...needs(data),
    ...(t.ticks.length ? ["## The night, hour by hour", md(`Local time · ${t.zone}`), "See report.html for the chart.", ...t.marks.map(({ label }) => md(label))] : []),
    ...(data.supervision?.length ? ["## Supervisor and night restarts", bullet(data.supervision)] : []),
    ...(data.cold.length ? ["## Cold cases", ...data.cold.map((row) => caseText(row, scores, data.mixedModels))] : []),
    ...(data.solved.length ? ["## Solved", ...data.solved.map((row) => caseText(row, scores, data.mixedModels))] : []),
    data.score && renderScoreMarkdown(data.score, md), ...data.closing.map((line) => md(line)), ...data.notes.map((line) => md(line)),
  ].filter(Boolean).join("\n\n") + "\n";
}

function commitFacts(row: ReportCase): string {
  const culprit = row.culprit!;
  const sha = culprit.sha.slice(0, 7);
  const commit = culprit.url ? `[${sha}](${culprit.url})` : sha;
  return `- Commit: ${commit}\n${bullet([culprit.subject, culprit.date, row.actual, row.status].filter((line): line is string => !!line))}`;
}

function messageSection(heading: string, entries: string[], limit: number): string[] {
  if (!entries.length) return [];
  const lines = [heading];
  let size = heading.length;
  for (const entry of entries) {
    if (size + entry.length + 1 > limit) break;
    lines.push(entry);
    size += entry.length + 1;
  }
  const remaining = entries.length - lines.length + 1;
  if (remaining) lines.push(`And ${remaining} more in the report.`);
  return lines;
}

function urgency(row: ReportCase, result?: ScoreResult): number {
  if (result === "wrong") return 0;
  if (gateRejected(row)) return 1;
  if (result === "fixes the report, differs from the maintainers") return 2;
  if (result === "cannot compare") return 3;
  if (result === "matches") return 4;
  return row.outcome === "fixed" ? 5 : 6;
}

function firstRecommendation(data: ReportData): string | undefined {
  const scores = new Map(data.score?.cases.map((entry) => [entry.case, entry]));
  const rows = [...data.solved, ...data.cold];
  const ranked = rows.map((row) => ({ row, rank: urgency(row, scores.get(row.id)?.result) })).sort((a, b) => a.rank - b.rank)[0];
  const row = ranked && ranked.rank < 6 ? ranked.row : rows.find(({ id }) => id === data.actions[0]?.id) ?? data.cold[0];
  if (!row) return;
  const recommendation = md(buildSbar(row, scores.get(row.id)).recommendation);
  const preview = recommendation.length > 200 ? `${recommendation.slice(0, 199).trimEnd()}…` : recommendation;
  return `${row.id} recommendation: ${preview}`;
}

export function renderReportMessage(data: ReportData): string {
  const { total, fixed, cold } = data.counts;
  const needs = messageSection("Needs you", data.actions.map(({ id, url, label }) => `${id}: ${label}${url ? ` — ${url}` : ""}`), 780);
  const recommendation = firstRecommendation(data);
  const cases = messageSection("Cold cases", data.cold.map(({ id, status }) => `${id}: ${status}`), 500 - (recommendation?.length ?? 0));
  const totals = data.date ? `Totals: ${total} ${total === 1 ? "report" : "reports"}${fixed ? ` · ${fixed} fixed` : ""}${cold ? ` · ${cold} still at large` : ""}.`
    : "Totals are unknown. See the report for details.";
  const sleep = data.timeline.sleep ? [`The computer slept for ${duration(data.timeline.sleep)}.`] : [];
  return [data.headline, ...needs, ...(recommendation ? [recommendation] : []), ...cases, totals, ...sleep, ""].join("\n");
}

function webhook(value: string): { type: "slack" | "discord"; url: URL } {
  const url = new URL(value);
  if (url.protocol === "https:" && !url.username && !url.password && !url.port && !url.search && !url.hash) {
    if (url.hostname === "hooks.slack.com" && /^\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(url.pathname)) return { type: "slack", url };
    if (url.hostname === "discord.com" && /^\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname)) return { type: "discord", url };
  }
  throw new Error("Expected a Slack or Discord HTTPS webhook URL.");
}

export async function sendReportMessage(message: string, webhookUrl: string, request: typeof fetch = fetch): Promise<void> {
  if (!message || message.length >= 1500) throw new Error("Expected a report message under 1500 characters.");
  let endpoint: ReturnType<typeof webhook>;
  try { endpoint = webhook(webhookUrl); } catch { throw new Error("Invalid report webhook URL."); }
  const payload = endpoint.type === "slack" ? { text: message.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!),
    mrkdwn: false, link_names: false, parse: "none", unfurl_links: false, unfurl_media: false }
    : { content: message, allowed_mentions: { parse: [] }, flags: 4 };
  let response: Response;
  try {
    response = await request(endpoint.url, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(10_000) });
  } catch { throw new Error("The report webhook request failed."); }
  if (!response.ok) throw new Error(`The report webhook returned HTTP ${response.status}.`);
}
