import type { ReportCase } from "./report-cases.ts";
import type { ReportAction, ReportData } from "./report-data.ts";
import { actionScores, renderScoreMarkdown } from "./score-view.ts";
import { escapeMarkdown as md } from "./report-markdown.ts";
import { modelLabel, refusalMessage } from "./model-choice.ts";
import { sbarLines } from "./report-sbar.ts";
import { outcomeGroup, outcomeLabels, reportHeadline, reportIntro, reviewNote, waitingForGate } from "./report-outcomes.ts";
import type { ScoreCase } from "./score-data.ts";

export { renderReportMessage } from "./report-message.ts";

const paragraph = (value: string): string => md(value.replace(/\s+/g, (space) => /[\r\n]/.test(space) ? "\n" : space)).replaceAll("\n", "\n> ");
const oneLine = (value: string): string => value.replace(/\s+/gu, " ").trim();
const bullet = (lines: readonly string[]) => lines.map((line) => `- ${md(oneLine(line))}`).join("\n");

function action({ id, label, url }: ReportAction, score?: string): string {
  const link = url ? `[${md(label)}](${url})` : md(label);
  return `- ${md(id)}: ${link}${score ? ` · ${md(oneLine(score))}` : ""}`;
}

function needs({ actions, score, solved, cold }: ReportData): string[] {
  if (score) {
    const scores = actionScores(score);
    return actions.length ? ["## Needs you", actions.map((row) => action(row, scores.get(row.id))).join("\n")] : [];
  }
  const prs = [...solved, ...cold].filter(({ pr }) => pr);
  const closed = prs.filter(({ pr }) => !pr?.open).map(({ id, pr }) => ({ id, label: "View pull request", url: pr!.url }));
  const rows = [...actions, ...closed];
  const labels = new Map(prs.map((row) => [row.id, outcomeLabels[outcomeGroup(row)]]));
  return rows.length ? ["## Needs you", reviewNote(prs), rows.map((row) => action(row, row.url && labels.get(row.id))).join("\n")] : [];
}

function outcomeTally(data: ReportData): string {
  const counts = new Map(Object.keys(outcomeLabels).map((key) => [key, 0]));
  for (const row of [...data.solved, ...data.cold]) {
    const key = outcomeGroup(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return bullet([...Object.entries(outcomeLabels).flatMap(([key, label]) => {
    const count = counts.get(key);
    return count ? [`${label}: ${count}`] : [];
  }), `Bug reports: ${data.counts.total}`]);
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
  const waiting = data.score ? [] : data.cold.filter(waitingForGate);
  const cold = data.score ? data.cold : data.cold.filter((row) => !waitingForGate(row));
  const notices = t.marks.map(({ label, recovery }) => md(recovery ? `${label} — ${recovery}` : label));
  return [`# ${md(reportHeadline(data), "heading")}`, md(data.date), ...reportIntro(data).map((line) => md(line)),
    !data.score && data.date ? outcomeTally(data) : "", evidence, ...needs(data),
    ...(t.ticks.length ? ["## The night, hour by hour", md(`Local time · ${t.zone}`), "See report.html for the chart.", ...notices] : []),
    ...(data.supervision?.length ? ["## Supervisor and night restarts", bullet(data.supervision)] : []),
    ...(waiting.length ? ["## Waiting for SonarQube", ...waiting.map((row) => caseText(row, scores, data.mixedModels))] : []),
    ...(cold.length ? ["## Cold cases", ...cold.map((row) => caseText(row, scores, data.mixedModels))] : []),
    ...(data.solved.length ? ["## Solved", ...data.solved.map((row) => caseText(row, scores, data.mixedModels))] : []),
    data.score && renderScoreMarkdown(data.score, md, data.hints), ...data.closing.map((line) => md(line)), ...data.notes.map((line) => md(line)),
  ].filter(Boolean).join("\n\n") + "\n";
}

function commitFacts(row: ReportCase): string {
  const culprit = row.culprit!;
  const sha = culprit.sha.slice(0, 7);
  const commit = culprit.url ? `[${sha}](${culprit.url})` : sha;
  return `- Commit: ${commit}\n${bullet([culprit.subject, culprit.date, row.actual, row.status].filter((line): line is string => !!line))}`;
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
