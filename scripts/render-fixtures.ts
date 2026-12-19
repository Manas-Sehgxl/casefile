import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { writeNightReport } from "../src/report.ts";
import { makeReportFixture } from "../test/fixtures/report-night.ts";

const root = mkdtempSync(join(tmpdir(), "casefile-fixtures-"));
for (const count of [6, 25] as const) {
  const paths = makeReportFixture(root, count);
  writeNightReport(paths);
  console.log(`${count} cases: ${pathToFileURL(join(paths.nightDir, "report.html"))}`);
}
