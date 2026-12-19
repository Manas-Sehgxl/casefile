import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { confinedDirectory, pathWithin } from "./night-paths.ts";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { durableWrite } from "./durable.ts";
import { loadNightDirectories } from "./night-config.ts";
import { readReportData } from "./report-data.ts";
import type { ReportData, ReportPaths } from "./report-data.ts";
import { renderReportHtml } from "./report-html.ts";
import { renderReportMarkdown, renderReportMessage, sendReportMessage } from "./report-text.ts";
import type { RunLog } from "./run-log.ts";

export function writeNightReport(paths: ReportPaths): ReportData {
  const data = readReportData(paths);
  durableWrite(pathWithin(paths.nightDir, "report.html"), renderReportHtml(data));
  durableWrite(pathWithin(paths.nightDir, "report.md"), renderReportMarkdown(data));
  durableWrite(pathWithin(paths.nightDir, "report-message.txt"), renderReportMessage(data));
  return data;
}

export async function finishNightReport(paths: ReportPaths, log: RunLog, titleTimeoutMs: number, signal?: AbortSignal): Promise<void> {
  if (log.last?.kind !== "complete") {
    if (!log.reporting) log.event({ kind: "reporting", step: "night", activity: "work", message: "Preparing the morning report." });
    try {
      const { recordReportTitles } = await import("./report-reporter.ts");
      await recordReportTitles(readReportData(paths), paths.stateDir, log, titleTimeoutMs, signal);
    }
    catch { if (!signal?.aborted) console.error("Could not prepare report titles."); }
    if (signal?.aborted) {
      log.event({ kind: "stop", step: "night", activity: "work", message: "Stopped; checkpoint kept." });
      return;
    }
    log.event({ kind: "complete", step: "night", activity: "work", message: `Night complete. Tokens: ${log.total()}.` });
    console.log(`Night tokens: ${log.total()}.`);
  }
  try { writeNightReport(paths); }
  catch { console.error("Could not write the morning report. The night data is intact. Rebuild it with npm run report."); }
}

function directories(config: string | undefined) {
  const name = config ?? "casefile.config.json";
  if (config !== undefined || lstatSync(name, { throwIfNoEntry: false })) return loadNightDirectories(name);
  const root = realpathSync(".");
  return { runsDir: confinedDirectory(root, "runs"), stateDir: confinedDirectory(root, ".casefile") };
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { config: { type: "string" }, send: { type: "boolean" } } });
  const [id] = positionals;
  if (positionals.length !== 1 || !id || !/^\d{8}T\d{9}Z$/.test(id)) throw new Error("Usage: npm run report -- <night> [--config FILE] [--send]");
  const { runsDir, stateDir } = directories(values.config);
  const nightDir = pathWithin(runsDir, id);
  const data = writeNightReport({ nightDir, stateDir });
  console.log(`Wrote ${id}/report.html, report.md and report-message.txt.`);
  if (values.send) {
    const url = process.env.CASEFILE_REPORT_WEBHOOK_URL;
    if (!url) throw new Error("Set CASEFILE_REPORT_WEBHOOK_URL before sending the report.");
    await sendReportMessage(renderReportMessage(data), url);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Could not build the morning report."); process.exitCode = 1; }
}
