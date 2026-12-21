import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { writeNightReport } from "../src/report.ts";
import { summarizeScore } from "../src/score-data.ts";
import { makeReportFixture } from "./fixtures/report-night.ts";

test("the morning report allows only its hashed stylesheet", (t) => {
  const root = mkdtempSync(join(tmpdir(), "casefile-report-csp-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = makeReportFixture(root, 6);
  const data = writeNightReport(paths, summarizeScore("fixture", []));
  const html = readFileSync(join(paths.nightDir, "report.html"), "utf8");
  const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)];
  assert.equal(styles.length, 1);
  const css = styles[0]![1]!;
  const hash = createHash("sha256").update(css, "utf8").digest("base64");
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1];
  assert.equal(policy, `default-src 'none'; style-src 'sha256-${hash}'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'`);
  const backdrop = css.match(/data:image\/svg\+xml,([^"]+)/)?.[1];
  assert.ok(backdrop?.includes("%23"));
  assert.match(decodeURIComponent(backdrop!), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(css, /@media\(prefers-reduced-motion:no-preference\)/);
  assert.doesNotMatch(html, /<[^>]+\sstyle\s*=|<script\b/i);

  const chartClass = html.match(/class="bi (layout-\d+)"/)?.[1];
  assert.ok(chartClass);
  assert.ok(css.includes(`.${chartClass}{--columns:${data.evidence?.columns}}`));
  const waitingClass = html.match(/class="bar waiting (layout-\d+)"/)?.[1];
  const waiting = data.timeline.idle[0];
  assert.ok(waitingClass && waiting);
  assert.ok(css.includes(`.${waitingClass}{left:${waiting.left.toFixed(4)}%;width:${waiting.width.toFixed(4)}%}`));
  assert.ok(html.includes('<div class="score-table" role="region" aria-label="Score table">'));
});
