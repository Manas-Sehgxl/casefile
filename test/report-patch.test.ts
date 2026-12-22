import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { renderPatch } from "../src/report-patch-html.ts";
import { readCrewPatch } from "../src/report-patch-store.ts";
import { parseReportPatch, readGitPatch } from "../src/report-patch.ts";
import { writeJson } from "../src/durable.ts";

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

function commit(repo: string, message: string): string {
  git(repo, "add", "--", ".");
  git(repo, "-c", "user.name=Patch test", "-c", "user.email=patch@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", message);
  return git(repo, "rev-parse", "HEAD").trim();
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "casefile-patch-"));
  const stateDir = join(root, "state");
  const caseDir = join(stateDir, "cases", "expr-1");
  const repoDir = join(caseDir, "candidate-1", "checkout");
  mkdirSync(repoDir, { recursive: true });
  git(repoDir, "init", "-q", "--template=");
  writeFileSync(join(repoDir, "comment.go"), "package sample\n// old comment\nfunc Keep() {}\n");
  writeFileSync(join(repoDir, "gone.go"), "package sample\nfunc Gone() {}\n");
  writeFileSync(join(repoDir, "bad.go"), 'package sample\nfunc Bad() string { return "old" }\n');
  writeFileSync(join(repoDir, "ignored_test.go"), "package sample\nfunc TestOld() {}\n");
  commit(repoDir, "parent");
  writeFileSync(join(repoDir, "comment.go"), "package sample\n// new comment\nfunc Keep() {}\n");
  rmSync(join(repoDir, "gone.go"));
  writeFileSync(join(repoDir, "bad.go"), 'package sample\nfunc Bad() string { return "<b>bad</b>\u202e" }\n');
  writeFileSync(join(repoDir, "new.go"), `package sample\nfunc Added() {\n${Array.from({ length: 270 }, (_, i) => `  value${i}++`).join("\n")}\n}\n`);
  writeFileSync(join(repoDir, "ignored_test.go"), "package sample\nfunc TestNew() {}\n");
  const sha = commit(repoDir, "candidate");
  return { root, stateDir, caseDir, repoDir, sha };
}

test("patches hide comment-only hunks, keep adds and deletes, cap lines, and sanitize hostile text", (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const patch = readGitPatch(f.repoDir, f.sha);
  assert.ok(patch);
  assert.ok(patch.hiddenHunks >= 1);
  assert.ok(patch.added > 240 && patch.removed > 0);
  assert.ok(patch.omittedLines > 0);
  assert.ok(patch.files.some(({ path }) => path === "gone.go"));
  assert.ok(patch.files.some(({ path }) => path === "new.go"));
  assert.ok(patch.files.every(({ path }) => path !== "ignored_test.go"));
  assert.ok(patch.files.flatMap(({ hunks }) => hunks).flatMap(({ lines }) => lines).length <= 240);
  const text = patch.files.flatMap(({ hunks }) => hunks).flatMap(({ lines }) => lines).map(({ text: line }) => line).join("\n");
  assert.ok(text.includes("<b>bad</b>"));
  assert.doesNotMatch(text, /\u202e/u);
});

test("patch hunk labels handle standard, functionless, and malformed headers", () => {
  const render = (header: string) => renderPatch({
    sha: "a".repeat(40), files: [{ path: "sample.go", hunks: [{ header, lines: [{ kind: "ctx", text: "line" }] }] }],
    hiddenHunks: 0, added: 0, removed: 0, omittedLines: 0,
  }, 10);
  assert.match(render("@@ -3,2 +17,4 @@ func Example"), /line 17  func Example/);
  assert.match(render("@@ -3 +17 @@"), /line 17  <\/span>/);
  const malformed = `@@ ${"x".repeat(100_000)}`;
  assert.ok(render(malformed).includes(malformed));
});

test("patch parsing keeps doubled markers in hunk text and counts only omitted changes", () => {
  const sha = "a".repeat(40);
  const context = Array.from({ length: 241 }, (_, index) => ` context ${index}`).join("\n");
  const diff = `diff --git a/sample.go b/sample.go\n--- a/sample.go\n+++ b/sample.go\n@@ -1 +1 @@\n++ added-prefix\n-- removed-prefix\n@@ -1,241 +1,241 @@\n${context}\n+ hidden-add\n- hidden-delete\n`;
  const patch = parseReportPatch(diff, sha);
  const lines = patch.files[0]?.hunks[0]?.lines ?? [];
  assert.ok(lines.some(({ kind, text }) => kind === "add" && text === "+ added-prefix"));
  assert.ok(lines.some(({ kind, text }) => kind === "del" && text === "- removed-prefix"));
  assert.equal(patch.added, 2);
  assert.equal(patch.removed, 2);
  assert.equal(patch.omittedLines, 2);
});

test("crew cache follows the latest saved candidate and remains useful without a candidate record", (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  const olderSha = git(f.repoDir, "rev-parse", `${f.sha}^`).trim();
  const cached = { sha: olderSha, hiddenHunks: 0, added: 0, removed: 0, omittedLines: 0, files: [] };

  writeJson(join(f.caseDir, "candidate-result-1.json"), { candidate: { dir: f.repoDir, sha: f.sha } });
  writeJson(join(f.caseDir, "fix-patch.json"), cached);
  const refreshed = readCrewPatch(f.stateDir, "expr-1");
  assert.equal(refreshed?.sha, f.sha);
  assert.ok(refreshed && refreshed.files.length > 0);

  const missingDir = join(f.caseDir, "candidate-1", "gone");
  writeJson(join(f.caseDir, "candidate-result-1.json"), { candidate: { dir: missingDir, sha: f.sha } });
  writeJson(join(f.caseDir, "fix-patch.json"), cached);
  assert.equal(readCrewPatch(f.stateDir, "expr-1"), undefined);

  rmSync(join(f.caseDir, "candidate-result-1.json"));
  writeJson(join(f.caseDir, "fix-patch.json"), cached);
  assert.deepEqual(readCrewPatch(f.stateDir, "expr-1"), cached);
});

test("crew patches survive a missing checkout, and reject missing or outside checkouts", (t) => {
  const f = fixture();
  t.after(() => rmSync(f.root, { recursive: true, force: true }));
  writeJson(join(f.caseDir, "candidate-result-1.json"), { candidate: { dir: f.repoDir, sha: f.sha } });
  const saved = readCrewPatch(f.stateDir, "expr-1");
  assert.equal(saved?.sha, f.sha);
  assert.ok(readFileSync(join(f.caseDir, "fix-patch.json"), "utf8").includes(f.sha));
  rmSync(join(f.caseDir, "candidate-1"), { recursive: true, force: true });
  assert.deepEqual(readCrewPatch(f.stateDir, "expr-1"), saved);

  const missingDir = join(f.stateDir, "cases", "expr-2");
  mkdirSync(missingDir, { recursive: true });
  writeJson(join(missingDir, "candidate-result-1.json"), { candidate: { dir: join(f.root, "missing"), sha: f.sha } });
  assert.equal(readCrewPatch(f.stateDir, "expr-2"), undefined);

  const outsideDir = join(f.stateDir, "cases", "expr-3");
  mkdirSync(outsideDir, { recursive: true });
  writeJson(join(outsideDir, "candidate-result-1.json"), { candidate: { dir: f.root, sha: f.sha } });
  assert.equal(readCrewPatch(f.stateDir, "expr-3"), undefined);

  const invalidDir = join(f.stateDir, "cases", "expr-4");
  mkdirSync(invalidDir, { recursive: true });
  writeJson(join(invalidDir, "candidate-result-1.json"), { candidate: { dir: f.repoDir, sha: "bad-ref" } });
  assert.equal(readCrewPatch(f.stateDir, "expr-4"), undefined);
});
