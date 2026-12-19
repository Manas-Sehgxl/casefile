import type { ReportCase } from "./report-cases.ts";
import type { ReportAction, ReportData } from "./report-data.ts";

const md = (value: string): string => value.replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g, (char) => `&#${char.charCodeAt(0)};`);
const paragraph = (value: string): string => md(value).replace(/\s*\n\s*/g, "\n> ");
const bullet = (lines: readonly string[]) => lines.map((line) => `- ${md(line)}`).join("\n");
const action = ({ id, label, url }: ReportAction) => `- ${md(id)}: ${url ? `[${md(label)}](${url})` : md(label)}`;

function code(value: string): string {
  const runs = value.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(2, ...runs.map((run) => run.length)) + 1);
  return `${fence}\n${value}\n${fence}`;
}

function caseText(row: ReportCase): string {
  return [`### ${md(row.id)} · ${md(row.title)}`, md(row.status),
    ...(row.reason ? [`> ${paragraph(row.reason)}`] : row.outcome && row.outcome !== "fixed" ? ["No further reason was recorded."] : []),
    md(row.historyStatus), ...(row.pr ? [`[Pull request](${row.pr.url})`] : []),
    ...(row.outcome === "fixed" ? [md(row.plainTitle ?? "Original title missing"), row.failure ? code(row.failure.line) : "Failure line missing."] : []),
  ].join("\n\n");
}

export function renderReportMarkdown(data: ReportData): string {
  const t = data.timeline;
  const e = data.evidence;
  const evidence = e && [`## ${md(e.heading)}`, md(e.caption), ...(e.grouping ? [md(e.grouping)] : []),
    e.rows.length ? bullet(e.rows.map(({ sha, label, cell }) => `${sha}: ${label}${cell === undefined ? " · Outside this range" : ""}`)) : "History journal evidence is missing.",
    `### ${md(e.case.id)}`, bullet([`Commit: ${e.case.culprit!.sha}`, `Subject: ${e.case.culprit!.subject ?? "missing"}`,
      `Author date: ${e.case.culprit!.date ?? "missing"}`, `Effect: ${e.case.actual ?? "missing"}`, e.case.status]),
    "### Failing test", md(e.case.failure?.test ?? "Test name missing"), e.case.failure ? code(e.case.failure.line) : "Failure line missing.",
    e.case.source ? code(e.case.source) : "Test source is missing.",
  ].join("\n\n");
  return [`# ${md(data.headline)}`, md(data.date), ...data.intro.map(md), ...data.notes.map(md), ...(evidence ? [evidence] : []),
    "## Needs you", data.actions.map(action).join("\n") || "No action was recorded.",
    "## The night, hour by hour", md(t.status), md(t.note), t.hours.map(({ label, segments }) => `### ${md(label)}\n\n${bullet(segments.map(({ label }) => label))}`).join("\n\n") || "No timed intervals were recorded.",
    ...t.marks.map(md), ...(data.cold.length ? ["## Cold cases", ...data.cold.map(caseText)] : []),
    "## Solved", ...data.solved.map(caseText), ...(data.solved.length ? [] : ["No fixes were recorded."]), ...data.closing.map(md), "",
  ].join("\n\n");
}

export function renderReportMessage(data: ReportData): string {
  const lines = [data.headline, data.date, ...data.intro, ...data.notes];
  const evidence = data.evidence;
  if (evidence) lines.push(`${evidence.case.id}: ${evidence.case.culprit!.sha.slice(0, 7)}.`);
  if (data.timeline.marks.length) lines.push("The timeline records a stop or restart.");
  lines.push(data.timeline.status, ...data.closing);
  const tail = "See report.html or report.md for the evidence and case details.";
  for (const { id, url, label } of data.actions) {
    const line = `${id}: ${label}${url ? ` ${url}` : "."}`;
    if ([...lines, line, tail, ""].join("\n").length >= 1500) break;
    lines.push(line);
  }
  return [...lines, tail, ""].join("\n");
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
