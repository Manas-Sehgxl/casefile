import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { Score } from "../src/score-data.ts";
import { canonicalKey, keyCommitment } from "../src/seal-data.ts";
import type { RevealedKey, Seal } from "../src/seal-data.ts";

const night = "20991219T120945228Z";
const sha = "a".repeat(40);
const report = JSON.stringify({ number: 2, title: "Unexpected result", body: "Expected something else.", createdAt: "2026-01-01T00:00:00Z" });
const write = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value));
const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "casefile-seal-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "project");
  const outName = "Public_seal-1.0";
  const out = join(cwd, outName);
  const sealed = join(out, "sealed.json");
  const nightDir = join(cwd, "runs", night);
  const revealed = join(nightDir, "revealed-key.json");
  const scorePath = join(nightDir, "score.json");
  const answers = join(root, "answers.json");
  const reportsDir = join(cwd, "reports");
  const reportFile = join(reportsDir, "issue.json");
  mkdirSync(reportsDir, { recursive: true });
  mkdirSync(nightDir, { recursive: true });
  write(join(cwd, "night.json"), { publish: false, targets: [{ name: "expr", headSha: sha, repoDir: cwd,
    reportsDir, githubRepo: "crew/expr", sonarProjectKey: "expr" }] });
  writeFileSync(reportFile, report);
  write(join(reportsDir, "issue-other.json"), { ...JSON.parse(report), number: 1 });
  write(answers, [{ case: "expr-2", answerable: false }, { case: "expr-999", answerable: false }, { case: "expr-1", answerable: false }]);
  for (const number of [1, 2]) {
    const dir = join(cwd, ".casefile", "cases", `expr-${number}`);
    mkdirSync(dir, { recursive: true });
    write(join(dir, "case.json"), { outcome: "cannot_tell" });
  }
  writeFileSync(join(root, "git"), `#!${process.execPath}\nrequire('node:assert/strict').deepEqual(process.argv.slice(2), ['rev-parse', '--verify', 'HEAD']);\nconsole.log('${sha}');\n`, { mode: 0o700 });

  function events(ids: string[] = ["expr-2", "expr-1"], at = "2099-12-19T12:00:00Z") {
    const rows = [{ at, kind: "start" }, ...ids.map((caseId) => ({ at, caseId })), { at, kind: "complete" }];
    writeFileSync(join(nightDir, "events.jsonl"), rows.map((row) => JSON.stringify({ activity: "work", ...row })).join("\n") + "\n{\"torn\":");
  }
  events();
  function invoke(command: string, args: string[], options: { cwd?: string; path?: string } = {}) {
    const script = fileURLToPath(new URL(`../src/${command}.ts`, import.meta.url));
    const env = { ...process.env, CASEFILE_ANSWERS: answers, PATH: options.path ?? `${root}${delimiter}${process.env.PATH}` };
    return spawnSync(process.execPath, [script, ...args], { cwd: options.cwd ?? cwd, env, encoding: "utf8" });
  }
  const seal = (name = outName, path?: string) => invoke("seal", ["--config", "night.json", "--out", name], { path });
  function sealOk() {
    const result = seal();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Commit and push sealed\.json to GitHub before starting the night/);
    const path = /^Private key and nonce: (.+)$/m.exec(result.stdout)?.[1];
    assert.ok(path);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    copyFileSync(sealed, join(cwd, "sealed.json"));
    return path;
  }
  const score = (name = "sealed.json") => invoke("score", ["--night", night, "--config", "night.json", "--sealed", name]);
  const prepare = () => invoke("score", ["prepare", "--config", "night.json"]);
  function verify(sealedName = "sealed.json", revealedName = "revealed-key.json") {
    copyFileSync(sealed, join(nightDir, "sealed.json"));
    return invoke("verify-seal", ["--sealed", sealedName, "--revealed", revealedName], { cwd: nightDir });
  }
  return { root, cwd, answers, sealed, revealed, nightDir, scorePath, reportFile, events, seal, sealOk, prepare, score, verify };
}

test("publishes a nonce-bound seal, scores from its private key, and verifies the public reveal", (t) => {
  const f = fixture(t);
  const privateFile = f.sealOk();
  const seal = read<Seal>(f.sealed);
  const { key, nonce } = read<RevealedKey>(privateFile);
  assert.deepEqual(key, [{ answerable: false, case: "expr-1" }, { answerable: false, case: "expr-2" }]);
  assert.match(nonce, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(seal).sort(), ["backlog", "casefileCommit", "commitment", "sealedAt", "version"]);
  assert.equal(seal.version, 1);
  assert.equal(seal.casefileCommit, sha);
  assert.deepEqual(seal.backlog.map((row) => row.case), ["expr-1", "expr-2"]);
  assert.equal(seal.backlog[1]?.sha256, createHash("sha256").update(report).digest("hex"));
  assert.equal(seal.commitment, createHash("sha256").update(Buffer.from(nonce, "hex")).update(JSON.stringify(key)).digest("hex"));
  write(f.answers, []);
  const prepared = f.prepare();
  assert.equal(prepared.status, 0, prepared.stderr);
  const scored = f.score();
  assert.equal(scored.status, 0, scored.stderr);
  const score = read<Score>(f.scorePath);
  assert.deepEqual(score.sealed, { commitment: seal.commitment, sealedAt: seal.sealedAt, verified: true, beforeFirstEvent: true });
  assert.equal(score.counts["right to decline"], 2);
  assert.deepEqual(read(f.revealed), { key, nonce });
  const verified = f.verify();
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(verified.stdout.trim(), "Seal verified: fingerprint matches.");
  for (const extension of ["html", "md"]) {
    assert.ok(readFileSync(join(f.nightDir, `report.${extension}`), "utf8").includes(`Rules sealed before the night: answer key fingerprint ${seal.commitment.slice(0, 12)} published `));
  }
});

test("sealed scoring requires a stamp covering the private answers before revealing the key", (t) => {
  const f = fixture(t);
  write(f.answers, [{ case: "expr-1", answerable: true, repoDir: f.cwd, fixSha: sha, testFiles: [] },
    { case: "expr-2", answerable: false }]);
  f.sealOk();
  const message = /was not prepared for these answers.*--config night\.json/;
  const missing = f.score();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, message);
  write(f.answers, []);
  const prepared = f.prepare();
  assert.equal(prepared.status, 0, prepared.stderr);
  const incomplete = f.score();
  assert.equal(incomplete.status, 1);
  assert.match(incomplete.stderr, message);
  assert.ok(!existsSync(f.scorePath) && !existsSync(f.revealed) && !existsSync(join(f.nightDir, ".score-work")));
});

test("seal only accepts plain output directory names and does not follow links", (t) => {
  const f = fixture(t);
  for (const name of ["../x", "/abs", "a/b", ".", "..", "a\\b", "public\n", ""]) {
    const result = f.seal(name);
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, /--out to be a plain directory name/);
  }
  assert.ok(!existsSync(join(f.root, "x")) && !existsSync(join(f.cwd, "a")));
  symlinkSync(f.root, join(f.cwd, "linked"), "dir");
  const linked = f.seal("linked");
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /symbolic link/);
  assert.ok(!existsSync(join(f.root, "sealed.json")));
});

test("seal works without a resolved Git executable", (t) => {
  const f = fixture(t);
  const result = f.seal(undefined, "");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read<Seal>(f.sealed).casefileCommit, undefined);
});

test("verify-seal and score only accept plain .json names for seal inputs", (t) => {
  const f = fixture(t);
  copyFileSync(f.sealOk(), f.revealed);
  for (const name of ["../x", "/abs", "a/b", ".", "../sealed.json", "/abs.json", "a/b.json", "sealed.json\n"]) {
    for (const result of [f.verify(name), f.verify(undefined, name)]) {
      assert.equal(result.status, 1, name);
      assert.match(result.stderr, /pass their plain \.json file names/);
    }
    const scored = f.score(name);
    assert.equal(scored.status, 1, name);
    assert.match(scored.stderr, /--sealed to be a plain \.json file name/);
  }
  symlinkSync(f.sealed, join(f.nightDir, "linked.json"));
  symlinkSync(f.revealed, join(f.nightDir, "linked-key.json"));
  symlinkSync(f.sealed, join(f.cwd, "linked.json"));
  assert.equal(f.verify("linked.json").status, 1);
  assert.equal(f.verify(undefined, "linked-key.json").status, 1);
  assert.match(f.score("linked.json").stderr, /regular public seal file/);
});

test("canonical keys and commitments use byte order for ASCII names", () => {
  const key = [{ case: "expr-2" }, { case: "expr-10", nested: { a: 1, _: 2, Z: 3 } }];
  const canonical = '[{"case":"expr-10","nested":{"Z":3,"_":2,"a":1}},{"case":"expr-2"}]';
  assert.equal(JSON.stringify(canonicalKey(key)), canonical);
  const nonce = "a5".repeat(32);
  assert.equal(keyCommitment({ key, nonce }), createHash("sha256").update(Buffer.from(nonce, "hex")).update(canonical).digest("hex"));
});

test("refuses to score if the private key was tampered with", (t) => {
  const f = fixture(t);
  const path = f.sealOk();
  const { key, nonce } = read<RevealedKey>(path);
  write(path, { key: key.map((row) => ({ ...row, answerable: true })), nonce });
  const result = f.score();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Private sealed key does not match the public commitment/);
  assert.ok(!existsSync(f.scorePath) && !existsSync(f.revealed));
});

test("refuses changed report bytes and a different set of journal cases", (t) => {
  const f = fixture(t);
  f.sealOk();
  writeFileSync(f.reportFile, report + "\n");
  const altered = f.score();
  assert.equal(altered.status, 1);
  assert.match(altered.stderr, /night's backlog does not match sealed.json/);
  assert.ok(!existsSync(f.scorePath) && !existsSync(f.revealed));
  writeFileSync(f.reportFile, report);
  f.events(["expr-1"]);
  const missing = f.score();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /night's backlog does not match sealed.json/);
});

test("refuses to seal and lists every missing answer", (t) => {
  const f = fixture(t);
  write(f.answers, []);
  const result = f.seal();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing answer-key entries: expr-1, expr-2/);
  assert.ok(!existsSync(f.sealed));
});

test("verify-seal exits 1 with a one-line verdict for a different nonce", (t) => {
  const f = fixture(t);
  const { key, nonce } = read<RevealedKey>(f.sealOk());
  write(f.revealed, { key, nonce: (nonce[0] === "0" ? "1" : "0") + nonce.slice(1) });
  const result = f.verify();
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "Seal not verified: fingerprint does not match.\n");
});

test("a late seal warns but still scores and does not claim that the rules came first", (t) => {
  const f = fixture(t);
  f.sealOk();
  f.events(undefined, "2000-01-01T00:00:00Z");
  const prepared = f.prepare();
  assert.equal(prepared.status, 0, prepared.stderr);
  const result = f.score();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /sealedAt is not earlier than the night's first event/);
  const { sealed } = read<Score>(f.scorePath);
  assert.ok(sealed && !sealed.beforeFirstEvent);
  assert.match(readFileSync(join(f.nightDir, "report.md"), "utf8"), /Seal time not before the first event/);
});
