import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { Score } from "../src/score-data.ts";
import { goTestFunctions } from "../src/go-source.ts";
import { fakeScorePodman } from "./score-podman.ts";

const night = "20261219T120945228Z";
const cli = fileURLToPath(new URL("../src/score.ts", import.meta.url));
const reportCli = fileURLToPath(new URL("../src/report.ts", import.meta.url));

const before = `package lib
import "testing"
func TestSame(t *testing.T) {}
func TestChanged(t *testing.T) {}
`;
const after = before.replace("TestChanged(t *testing.T) {}", 'TestChanged(t *testing.T) { t.Log("maintainer overlay") }') +
  "func TestAdded(t *testing.T) {}\n";
const repro = `package casefile_repro
import (
  "testing"
  _ "example.org/old/lib"
)
func TestCasefileRepro(t *testing.T) { t.Log("CASEFILE_BUG:") }
`;

function setup(t: TestContext, moduleDir = ".") {
  const root = mkdtempSync(join(tmpdir(), "casefile-score-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const cwd = join(root, "night");
  const nightDir = join(cwd, "runs", night);
  const stateDir = join(cwd, "state");
  const config = "config.json";
  const answersFile = join(root, "answers.json");
  const work = join(repo, moduleDir);
  mkdirSync(join(work, "lib"), { recursive: true });
  mkdirSync(nightDir, { recursive: true });
  writeFileSync(join(cwd, config), JSON.stringify({ stateDir: "state", runsDir: "runs", targets: [{ name: "expr", moduleDir }] }));
  if (moduleDir !== ".") {
    mkdirSync(join(repo, "sibling"));
    writeFileSync(join(repo, "sibling", "go.mod"), "module example.org/sibling\n");
  }
  writeFileSync(join(root, "podman"), `#!${process.execPath}\n${fakeScorePodman}`, { mode: 0o700 });
  const env = { ...process.env, PATH: `${root}${delimiter}${process.env.PATH}` };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "--template=");
  const commit = (state: string, files: string, mod = "example.org/old") => {
    writeFileSync(join(work, "state"), state);
    writeFileSync(join(work, "go.mod"), `module ${mod}\n${moduleDir === "." ? "" : "replace example.org/sibling => ../sibling\n"}`);
    writeFileSync(join(work, "lib", "lib_test.go"), files);
    git("add", "--", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "commit", "-qm", state);
    return git("rev-parse", "HEAD");
  };
  function invoke(answers: string | undefined, ...args: string[]) {
    return execFileSync(process.execPath, [cli, ...args, "--config", config], {
      cwd, env: { ...env, CASEFILE_ANSWERS: answers }, encoding: "utf8", stdio: "pipe",
    });
  }
  const done = (withAnswers = true) => invoke(withAnswers ? answersFile : undefined, "--night", night);
  const prepare = () => invoke(answersFile, "prepare");
  function events(ids: string[], complete = true) {
    const rows = ids.map((caseId) => ({ caseId, activity: "work", at: "2026-12-19T12:00:00Z" }));
    writeFileSync(join(nightDir, "events.jsonl"), [...rows, { kind: complete ? "complete" : "stop", activity: "work", at: "2026-12-19T13:00:00Z" }]
      .map((row) => JSON.stringify(row) + "\n").join("") + '{"torn":');
  }
  function add(n: number, state: Record<string, unknown>) {
    const id = `expr-${n}`;
    const dir = join(stateDir, "cases", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "case.json"), JSON.stringify({ report: { title: `Case ${n}` }, ...state }));
    return id;
  }
  return { cwd, repo, nightDir, stateDir, config, answersFile, git, commit, events, add, done, prepare, invoke,
    stamp: join(stateDir, "go-cache", "score-prepared.json"), callsPath: join(root, "calls"), calls: () => readFileSync(join(root, "calls"), "utf8") };
}

test("compares independently, counts every case, and resumes before publishing the report", (t) => {
  const f = setup(t);
  const parent = f.commit("good", before);
  const culprit = f.commit("bug", before);
  const fixed = f.commit("maintainer", after, "example.org/new");
  const target = { repoDir: f.repo, headSha: culprit };
  const outcomes = ["match", "different", "build", "wrong"];
  const ids = outcomes.map((state, i) => {
    f.git("switch", "-q", "--detach", state === "wrong" ? parent : culprit);
    const sha = f.commit(state, before);
    return f.add(i + 1, { target, repro: { source: repro }, outcome: "fix_unchecked", verified: true,
      report: { hint: i === 0 }, candidate: { dir: f.repo, sha }, ...((i === 0 || i === 3) && { history: { kind: "culprit", sha: culprit } }) });
  });
  ids.push(f.add(5, { outcome: "error" }), f.add(6, { outcome: "cannot_tell" }), f.add(7, { outcome: "not_reproduced" }));
  ids.push(f.add(8, { outcome: "cannot_tell" }), f.add(9, { outcome: "not_reproduced" }));
  f.events([...ids, ids[0]!]);
  const yes = (id: string) => ({ case: id, answerable: true, repoDir: f.repo, fixSha: fixed, testFiles: ["lib/lib_test.go"] });
  const answers = [...ids.slice(0, 5).map(yes), ...ids.slice(5, 7).map((id) => ({ case: id, answerable: false })), yes("expr-999")];
  writeFileSync(f.answersFile, JSON.stringify([...answers, { ...yes(ids[7]!), testFiles: ["../evil_test.go"] }]));
  assert.throws(f.prepare, /repository-relative/);
  writeFileSync(f.answersFile, JSON.stringify(answers));
  f.prepare();

  const htmlPath = join(f.nightDir, "report.html");
  mkdirSync(htmlPath);
  assert.throws(f.done, /EISDIR/);
  const calls = f.calls();
  assert.equal(calls.trim().split("\n").length, 15);
  rmSync(htmlPath, { recursive: true });
  assert.match(f.done(), /Scored 9 cases/);
  assert.equal(f.calls(), calls);
  const score = JSON.parse(readFileSync(join(f.nightDir, "score.json"), "utf8")) as Score;
  const maintainerFixes = JSON.parse(readFileSync(join(f.nightDir, "maintainer-fixes.json"), "utf8")) as Record<string, { sha: string }>;
  assert.equal(Object.keys(maintainerFixes).length, 4);
  assert.equal(maintainerFixes[ids[0]!]?.sha, fixed.slice(0, 7));
  assert.ok(!JSON.stringify(maintainerFixes).includes(f.repo));
  assert.equal(score.total, 9);
  assert.equal(score.errors, 1);
  assert.equal(score.hinted, 1);
  assert.deepEqual(score.cases.map(({ result }) => result), ["matches", "fixes the report, differs from the maintainers",
    "cannot compare", "wrong", "no fix", "right to decline", "should have declined", "cannot compare", "cannot compare"]);
  const different = score.cases[1]!;
  assert.deepEqual([different.a?.kind, different.b?.kind, different.crewReproOnFix?.kind], ["fail", "pass", "pass"]);
  assert.match(score.cases[2]!.reason!, /Go build failed: .*undefined: NewAPI/);
  assert.equal(score.cases[2]!.b?.kind, "pass");
  assert.deepEqual(score.cases[0]!.culprit, { sha: culprit, ancestor: true, parent, reproduction: { kind: "pass" } });
  assert.equal(score.cases[3]!.culprit?.ancestor, false);

  assert.match(score.cases[8]!.reason!, /No answer/);
  const markdown = readFileSync(join(f.nightDir, "report.md"), "utf8");
  assert.match(markdown, /How often was the crew right\?[\s\S]*1 of 9 cases \(11%\)/);
  assert.match(markdown, /may have seen older code during its training/);
  assert.match(readFileSync(htmlPath, "utf8"), /undefined: NewAPI &lt;script&gt;/);
  assert.doesNotMatch(readFileSync(htmlPath, "utf8"), /NewAPI <script>/);
  rmSync(f.answersFile);
  execFileSync(process.execPath, [reportCli, night, "--config", f.config], { cwd: f.cwd });
  assert.match(readFileSync(htmlPath, "utf8"), /1 of the \d+ fixes that we could compare match the maintainers/);
  assert.equal(f.calls(), calls);

  f.done(false);
  const historyOnly = JSON.parse(readFileSync(join(f.nightDir, "score.json"), "utf8")) as Score;
  assert.equal(historyOnly.sealed, false);
  assert.match(readFileSync(htmlPath, "utf8"), /This night was not pre-registered\./);
  assert.equal(historyOnly.cases[0]?.culprit?.reproduction?.kind, "pass");
  assert.equal(historyOnly.cases[0]?.a, undefined);
});

test("prepares each maintainer commit and module once, then scores the subfolder offline", (t) => {
  const f = setup(t, "go");
  const headSha = f.commit("bug", before);
  const fixed = f.commit("maintainer", after, "example.org/new");
  f.git("switch", "-q", "--detach", headSha);
  const sha = f.commit("match", before);
  const ids = ["expr-1", "expr-2"];
  writeFileSync(f.answersFile, JSON.stringify([
    ...ids.map((id) => ({ case: id, answerable: true, repoDir: f.repo, fixSha: fixed, testFiles: ["go/lib/lib_test.go"] })),
    { case: "expr-3", answerable: false },
  ]));
  assert.match(f.prepare(), /Prepared Go dependencies for 1 maintainer commits/);
  assert.deepEqual(JSON.parse(readFileSync(f.stamp, "utf8")), {
    answersSha256: createHash("sha256").update(readFileSync(f.answersFile)).digest("hex"),
    commits: [{ repoDir: f.repo, sha: fixed, moduleDir: "go" }],
  });
  assert.deepEqual(f.calls().trim().split("\n").map((line) => JSON.parse(line)), [["maintainer", "download"]]);
  for (const n of [1, 2]) f.add(n, { target: { repoDir: f.repo, headSha, moduleDir: "go" }, repro: { source: repro },
    outcome: "fix_unchecked", candidate: { dir: f.repo, sha } });
  f.events(ids);
  f.done();
  assert.equal(f.calls().trim().split("\n").length, 7);
  const { cases } = JSON.parse(readFileSync(join(f.nightDir, "score.json"), "utf8")) as Score;
  assert.deepEqual(cases.map(({ result }) => result), ["matches", "matches"]);
});

test("a failing A stays decisive when B is missing and is wrong when B fails", (t) => {
  const f = setup(t);
  const headSha = f.commit("bug", before);
  const missing = f.commit("maintainer-missing", after);
  f.git("switch", "-q", "--detach", headSha);
  const failing = f.commit("maintainer-failing", after);
  const candidates = ["different", "crew-missing"].map((state) => {
    f.git("switch", "-q", "--detach", headSha);
    return { dir: f.repo, sha: f.commit(state, before) };
  });
  const ids = [...candidates, candidates[0]!].map((candidate, i) => f.add(i + 1, {
    target: { repoDir: f.repo, headSha }, repro: { source: repro }, outcome: "fix_unchecked", candidate,
  }));
  f.events(ids);
  writeFileSync(f.answersFile, JSON.stringify(ids.map((id, i) => ({ case: id, answerable: true, repoDir: f.repo,
    fixSha: i < 2 ? missing : failing, testFiles: ["lib/lib_test.go"], note: "Answer context" }))));
  f.prepare();
  const htmlPath = join(f.nightDir, "report.html");
  mkdirSync(htmlPath);
  assert.throws(f.done, /EISDIR/);
  const calls = f.calls();
  rmSync(htmlPath, { recursive: true });
  f.done();
  assert.equal(f.calls(), calls);
  const { cases } = JSON.parse(readFileSync(join(f.nightDir, "score.json"), "utf8")) as Score;
  assert.deepEqual(cases.map(({ a, b, crewReproOnFix, result }) => [a?.kind, b?.kind, crewReproOnFix?.kind, result]), [
    ["fail", "cannot compare", "pass", "fixes the report, differs from the maintainers"],
    ["fail", "cannot compare", "cannot compare", "wrong"],
    ["fail", "fail", "pass", "wrong"],
  ]);
  assert.match(cases[0]!.note!, /Answer context; B: Go build failed/);
  assert.match(cases[1]!.note!, /Crew fix: Go build failed/);
  assert.match(cases[2]!.reason!, /Both cross-checks failed \(A and B\)/);
  assert.equal(cases[2]!.note, "Answer context");
});

test("rejects missing, stale, and incomplete stamps before running checks", (t) => {
  const f = setup(t);
  const headSha = f.commit("bug", before);
  const fixes = [f.commit("maintainer", after), f.commit("another-fix", after)].sort().reverse();
  const ids = fixes.map((_, i) => f.add(i + 1, { target: { repoDir: f.repo, headSha }, repro: { source: repro } }));
  const answers = JSON.stringify(ids.map((id, i) => ({ case: id, answerable: true, repoDir: f.repo, fixSha: fixes[i], testFiles: [] })));
  writeFileSync(f.answersFile, answers);
  f.events(ids);
  const message = /The Go module cache for this state folder was not prepared for these answers\. Run: npm run score -- prepare --config config\.json \(needs network\), then score again\./;
  assert.throws(f.done, message);
  assert.ok(!existsSync(f.callsPath));
  f.prepare();
  const calls = f.calls();
  const stamp = JSON.parse(readFileSync(f.stamp, "utf8")) as { commits: { sha: string }[] };
  assert.deepEqual(stamp.commits.map(({ sha }) => sha), [...fixes].reverse());
  writeFileSync(f.answersFile, answers + "\n");
  assert.throws(f.done, message);
  writeFileSync(f.answersFile, answers);
  stamp.commits.pop();
  writeFileSync(f.stamp, JSON.stringify(stamp));
  assert.throws(f.done, message);
  assert.equal(f.calls(), calls);
  assert.ok(!existsSync(join(f.nightDir, ".score-work")) && !existsSync(join(f.nightDir, "score.json")));
});

test("does not stamp a failed dependency download", (t) => {
  const f = setup(t);
  const fixSha = f.commit("failed-download", after);
  writeFileSync(f.answersFile, JSON.stringify([{ case: "expr-1", answerable: true, repoDir: f.repo, fixSha, testFiles: [] }]));
  assert.throws(f.prepare, /Go dependency download failed/);
  assert.ok(!existsSync(f.stamp));
});

test("reports missing modules in both build JSON and plain Go diagnostics", (t) => {
  const f = setup(t);
  const headSha = f.commit("bug", before);
  const fixSha = f.commit("offline-lookup", after);
  const sha = f.commit("read-only-cache", before);
  const id = f.add(1, { target: { repoDir: f.repo, headSha }, repro: { source: repro }, outcome: "fix_unchecked",
    candidate: { dir: f.repo, sha } });
  writeFileSync(f.answersFile, JSON.stringify([{ case: id, answerable: true, repoDir: f.repo, fixSha, testFiles: ["lib/lib_test.go"] }]));
  f.events([id]);
  f.prepare();
  f.done();
  const { cases } = JSON.parse(readFileSync(join(f.nightDir, "score.json"), "utf8")) as Score;
  const unavailable = { kind: "cannot compare", reason: "Go module missing from the prepared cache; run score prepare" };
  assert.deepEqual(cases[0]?.a, unavailable);
  assert.deepEqual(cases[0]?.b, unavailable);
  assert.equal(cases[0]?.result, "cannot compare");
});

test("requires a completed journal before reading answers", (t) => {
  const f = setup(t);
  f.events([], false);
  assert.throws(f.done, /requires a completed night/);
  assert.throws(() => readFileSync(join(f.nightDir, "score.json")), { code: "ENOENT" });
});

test("score only accepts answers through the environment and requires a regular JSON file", (t) => {
  const f = setup(t);
  assert.throws(() => f.invoke(undefined, "--night", night, "--answers", f.answersFile), /Unknown option '--answers'/);
  assert.throws(() => f.invoke(undefined, "prepare"), /Set CASEFILE_ANSWERS/);
  mkdirSync(f.answersFile);
  assert.throws(f.prepare, /regular \.json answers file/);
  const text = join(f.cwd, "answers.txt");
  writeFileSync(text, "[]");
  assert.throws(() => f.invoke(text, "prepare"), /regular \.json answers file/);
  const cached = join(f.stateDir, "go-cache", "answers.json");
  writeFileSync(cached, "[]");
  assert.throws(() => f.invoke(cached, "prepare"), /outside the Go cache/);
});

test("finds only top-level Go Test functions, not methods, literals, or comments", () => {
  const source = ["func TestΩ(t *testing.T) { t.Log(`func TestString() {}`) }", "func (v T) TestMethod() {}", "// func TestComment() {}",
    "func Testlower(t *testing.T) {}", "func Test(t *testing.T) {}"].join("\n");
  assert.deepEqual([...goTestFunctions(source).keys()], ["TestΩ", "Test"]);
});
