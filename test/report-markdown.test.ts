import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { escapeMarkdown } from "../src/report-markdown.ts";
import { renderReportMarkdown } from "../src/report-text.ts";
import { writeNightReport } from "../src/report.ts";
import { summarizeScore } from "../src/score-data.ts";
import { makeReportFixture } from "./fixtures/report-night.ts";

test("plain report punctuation is unchanged in Markdown", () => {
  const plain = "12 bugs fixed, 13 still at large. expr-841: api/prometheus/v1 (16%), repro_test.go; 2 * 3.";
  assert.equal(escapeMarkdown(plain), plain);
  assert.equal(escapeMarkdown("left | right"), "left | right");
});

test("untrusted Markdown links, images, HTML, and formatting stay inert", () => {
  const hostile = "# heading\n<img src=x> & [link](javascript:bad) ![img](https://bad.test/p.png)\n> quote\n- item\n12. item\n---\n| --- | --- |\n**bold** _em_ `code`";
  const escaped = "\\# heading\n&lt;img src=x&gt; & \\[link\\](javascript:bad) !\\[img\\](`https://bad.test/p.png`)\n";
  assert.equal(escapeMarkdown(hostile), escaped +
    "&gt; quote\n\\- item\n12\\. item\n\\---\n\\| --- | --- |\n\\*\\*bold\\*\\* \\_em\\_ `code`");
  assert.equal(escapeMarkdown("hello | bye\n# heading", "cell"), "hello \\| bye # heading");
  assert.equal(escapeMarkdown("https://bad.test www.bad.test name@bad.test"), "`https://bad.test` `www.bad.test` `name@bad.test`");
});

test("code spans, ampersands and Go wildcard names are readable in raw Markdown", () => {
  assert.equal(escapeMarkdown("Parsing &Cli{} calls `Run()`; `filter(...)[0]` is allowed."), "Parsing &Cli{} calls `Run()`; `filter(...)[0]` is allowed.");
  assert.equal(escapeMarkdown("Literal &gt; &frac12; &#60; &#x3e; &missing"), "Literal &amp;gt; &amp;frac12; &amp;#60; &amp;#x3e; &missing");
  assert.equal(escapeMarkdown("The expr.Disable*() functions", "heading"), "The `expr.Disable*()` functions");
  assert.equal(escapeMarkdown("`<img> [link](bad) &lt;` after <img>"), "`<img> [link](bad) &lt;` after &lt;img&gt;");
  assert.equal(escapeMarkdown("``literal ` and [link](bad)``"), "``literal ` and [link](bad)``");
  assert.equal(escapeMarkdown("*`<img>`*"), "\\*`<img>`\\*");
  assert.equal(escapeMarkdown("`before\n<em>`", "heading"), "\\`before &lt;em&gt;\\`");
  assert.equal(escapeMarkdown("`left | right`", "cell"), "\\`left \\| right\\`");
  assert.equal(escapeMarkdown("www.example.test`<code>`"), "`www.example.test`&#8203;`<code>`");
});

test("Needs you distinguishes unscored fixes from scores without changing stored results", (t) => {
  const root = mkdtempSync(join(tmpdir(), "casefile-report-score-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = makeReportFixture(root, 6);
  const unscored = writeNightReport(paths);
  assert.equal(unscored.hints, undefined);
  const fixes = unscored.actions.filter(({ label }) => label === "Review the fix");
  assert.equal(fixes.length, 2);
  const read = (name: string) => readFileSync(join(paths.nightDir, name), "utf8");
  assert.match(read("report.md"), /## Needs you\n\nThese fixes passed the crew's checks\. Checks do not prove a fix is what the maintainers would do, so review each one\.\n\n- /);
  assert.match(read("report.html"), /<h2 id="needs">2 pull requests to review<\/h2>/);

  const reason = "the crew's test fails on the maintainers' fix";
  const stored = "fixes the report, differs from the maintainers";
  const displayed = "Partly matches";
  const score = summarizeScore("fixture", [
    { case: fixes[1]!.id, result: stored, hint: false, note: "left | right\n# heading" },
    { case: fixes[0]!.id, result: "wrong", hint: false, b: { kind: "fail" } },
  ]);
  const scorePath = join(paths.nightDir, "score.json");
  const serialized = JSON.stringify(score);
  writeFileSync(scorePath, serialized);
  writeNightReport(paths, score);
  assert.equal(read("score.json"), serialized);
  assert.equal(score.counts[stored], 1);
  const markdown = read("report.md");
  assert.ok(markdown.includes(`- ${fixes[0]!.id}: [Review the fix](${fixes[0]!.url}) · Check first: ${reason}`));
  assert.ok(markdown.includes(`- ${fixes[1]!.id}: [Review the fix](${fixes[1]!.url}) · ${displayed}`));
  assert.ok(markdown.includes(`- ${displayed}: 1 of 2 cases (50%)`));
  assert.ok(markdown.includes(`| ${fixes[1]!.id} | ${displayed} · left \\| right # heading |`));
  const html = read("report.html");
  assert.match(html, /<span class="sc">Wrong<\/span>/);
  assert.match(html, /<span class="sc">Partly matches<\/span>/);
  assert.match(html, /<summary>Details<\/summary><ul><li>left \| right\n# heading/);
  assert.match(html, /<li>Partly matches: 1 of 2 cases \(50%\)<\/li>/);
  for (const report of [markdown, html]) {
    assert.ok(!report.includes(stored));
    assert.doesNotMatch(report, /These fixes passed/);
  }

  const sealed = summarizeScore("fixture", [
    { case: fixes[0]!.id, result: "wrong", hint: true },
    { case: fixes[1]!.id, result: stored, hint: false },
  ]);
  sealed.sealed = { sealedAt: "2026-12-19T11:00:00.000Z", commitment: "a".repeat(64), verified: true, beforeFirstEvent: true };
  writeNightReport(paths, sealed);
  assert.equal(writeNightReport(paths, sealed).hints, undefined);
  const unopenedMarkdown = read("report.md");
  assert.match(unopenedMarkdown, /Not opened/);
  assert.doesNotMatch(unopenedMarkdown, /Reports with a hint|\| Yes \|$/m);
  writeFileSync(join(paths.nightDir, "revealed-key.json"), JSON.stringify({ nonce: "b".repeat(64), key: [
    { case: fixes[0]!.id, hint: true }, { case: fixes[1]!.id, hint: false },
  ] }));
  const opened = writeNightReport(paths, sealed);
  assert.deepEqual([...opened.hints!], [fixes[0]!.id]);
  const hintedMarkdown = read("report.md");
  assert.match(hintedMarkdown, /Reports with a hint \(included above\): 1 of 2 cases \(50%\)/);
  const hintedRow = hintedMarkdown.split("\n").find((line) => line.startsWith(`| ${fixes[0]!.id} |`));
  const unhintedRow = hintedMarkdown.split("\n").find((line) => line.startsWith(`| ${fixes[1]!.id} |`));
  assert.match(hintedRow ?? "", /\| Yes \|$/);
  assert.match(unhintedRow ?? "", /\| No \|$/);

  const withHostileText = renderReportMarkdown({ ...unscored, intro: ["<img> [link](bad) ![image](bad)\n# heading"] });
  assert.ok(withHostileText.includes("&lt;img&gt; \\[link\\](bad) !\\[image\\](bad)\n\\# heading"));
});

test("block-start checks match edge cases and stay linear on long hostile lines", () => {
  const escapedCases: Array<[string, string]> = [
    ["___", "\\___"],
    ["_ _ _", "\\_ _ _"],
    ["_\t_\t_   \t", "\\_\t_\t_   \t"],
    ["=", "\\="],
    ["===", "\\==="],
    ["===  \t", "\\===  \t"],
    ["---", "\\---"],
    ["| --- | --- |", "\\| --- | --- |"],
    [":---:", "\\:---:"],
    ["| - \t", "\\| - \t"],
    ["-", "\\-"],
    ["- item", "\\- item"],
    ["### heading", "##\\# heading"],
  ];
  for (const [input, expected] of escapedCases) {
    assert.equal(escapeMarkdown(input), expected);
  }

  const unchangedCases = [
    "__",
    "_ _ x",
    "_\u00a0_\u00a0_",
    "= =",
    "=x",
    "=\u00a0",
    "|",
    ":",
    "| : |",
    "---x",
    "| --- | x",
    "",
  ];
  for (const input of unchangedCases) {
    assert.equal(escapeMarkdown(input), input);
  }

  const hostile: Array<[string, string]> = [
    [" _".repeat(50_000) + "x", "_ ".repeat(49_999) + "\\_x"],
    [" _".repeat(50_000) + " x", "_ " + "_ ".repeat(49_999) + "x"],
    ["_" + " _".repeat(50_000) + " x", "_" + " _".repeat(50_000) + " x"],
    ["=".repeat(50_000) + "x", "=".repeat(50_000) + "x"],
    ["-".repeat(50_000) + "x", "-".repeat(50_000) + "x"],
  ];
  for (const [line, expected] of hostile) {
    const start = performance.now();
    assert.equal(escapeMarkdown(line), expected);
    assert.ok(performance.now() - start < 500, `slow escapeMarkdown for prefix ${line.slice(0, 8)}`);
  }
});
