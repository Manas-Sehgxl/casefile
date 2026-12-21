import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { preparedCommitKey, stampScoreCache } from "../src/score-cache.ts";
import type { PreparedCommit } from "../src/score-cache.ts";

test("orders prepared cache stamp entries by ASCII byte order", (t) => {
  const cacheDir = mkdtempSync(join(tmpdir(), "casefile-score-cache-"));
  t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  const lower = { repoDir: cacheDir, sha: "a".repeat(40), moduleDir: "a" };
  const upper = { ...lower, moduleDir: "Z" };
  const commits = new Map([lower, upper].map((commit) => [preparedCommitKey(commit), commit]));
  stampScoreCache(cacheDir, Buffer.from("[]"), commits);
  const stamp = JSON.parse(readFileSync(join(cacheDir, "score-prepared.json"), "utf8")) as { commits: PreparedCommit[] };
  assert.deepEqual(stamp.commits, [upper, lower]);
});
