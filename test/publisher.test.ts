import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { createPublisher } from "../src/publisher.ts";
import { neutraliseGitHub } from "../src/publish-values.ts";
import { waitForGate } from "../src/sonar.ts";
import { executable, fakeBin, fakeGh } from "./fake-gh.ts";

const repo = "crew/fork";
const branch = "casefile/job";
const ref = `refs/heads/${branch}`;
const head = "a".repeat(40);
const other = "b".repeat(40);
const draft = { repo, branch, title: "Fix parser", body: "Hello @org/team; fixes #12 and closes org/repo#34." };

test("neutralises closing references without changing ordinary uses of closing words", () => {
  assert.equal(neutraliseGitHub("Fixes the bug. Closes: #12; Resolves **_/repo#34; fixed https://example.com."),
    "Fixes the bug. C\u200Bloses: ＃12; R\u200Besolves **_/repo＃34; f\u200Bixed https://example.com.");
  const plain = `closes ${"_".repeat(20_000)}/repo without a number`;
  assert.equal(neutraliseGitHub(plain), plain);
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function localRepo(t: TestContext) {
  const bin = await fakeBin(t);
  const remote = join(bin, "remote.git");
  const repoDir = join(bin, "repo");
  await mkdir(repoDir);
  git(bin, "init", "--bare", "--initial-branch=main", remote);
  git(repoDir, "init", "--initial-branch=main");
  git(repoDir, "remote", "add", "origin", remote);
  const commit = (message: string) => {
    git(repoDir, "-c", "user.name=Crew", "-c", "user.email=crew@example.invalid", "commit", "--no-gpg-sign", "--allow-empty", "-m", message);
    return git(repoDir, "rev-parse", "HEAD");
  };
  const baseSha = commit("base");
  const expectedHead = commit("fix");
  const competing = commit("someone else's work");
  const publisher = createPublisher({ allowedRepos: [repo], localRemotes: [remote] });
  return { bin, remote, repoDir, competing, options: { repoDir, branch, expectedHead, baseSha }, publisher };
}

async function ghFixture(t: TestContext) {
  const bin = await fakeBin(t);
  const path = await fakeGh(bin, head);
  interface State {
    creates: number;
    patches: number;
    ready: number;
    checkSha: string;
    app?: string;
    prs: { body: string; title: string; state: string; head: { sha: string } }[];
  }
  const read = async (): Promise<State> => JSON.parse(await readFile(path, "utf8")) as State;
  const change = async (update: (state: State) => void): Promise<void> => {
    const state = await read();
    update(state);
    await writeFile(path, JSON.stringify(state));
  };
  return { read, change, publisher: createPublisher({ allowedRepos: [repo] }) };
}

test("retries an unrecorded push without writing again, then leases a replacement", async (t) => {
  const { bin, remote, repoDir, options, publisher } = await localRepo(t);
  assert.notEqual(git(repoDir, "rev-parse", "HEAD"), options.expectedHead);
  await publisher.pushFix(options); // Simulate losing all local job state after the remote write.
  assert.equal(git(remote, "rev-parse", ref), options.expectedHead);
  await executable(bin, "git", String.raw`
const { spawnSync } = require('node:child_process');
const { delimiter } = require('node:path');
const args = process.argv.slice(2);
if (args.includes('push')) process.exit(55);
const env = { ...process.env, PATH: process.env.PATH.split(delimiter).slice(1).join(delimiter) };
process.exit(spawnSync('git', args, { env, stdio: 'inherit' }).status ?? 1);
`);
  await publisher.pushFix(options);
  assert.equal(git(remote, "rev-parse", ref), options.expectedHead);
  await unlink(join(bin, "git"));
  await publisher.pushFix({ ...options, expectedHead: options.baseSha });
  assert.equal(git(remote, "rev-parse", ref), options.baseSha);
  assert.equal(git(repoDir, "config", "--local", "--get-regexp", "^remote.origin.url$"), `remote.origin.url ${remote}`);
  assert.throws(() => git(repoDir, "config", "--local", "--get", "credential.helper"));
});

test("does not overwrite a push that races with our lease", async (t) => {
  const { bin, remote, competing, options, publisher } = await localRepo(t);
  await publisher.pushFix({ ...options, expectedHead: options.baseSha });
  await executable(bin, "git", String.raw`
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { delimiter } = require('node:path');
const args = process.argv.slice(2);
const env = { ...process.env, PATH: process.env.PATH.split(delimiter).slice(1).join(delimiter) };
const run = (argv) => spawnSync('git', argv, { env, stdio: 'inherit' }).status ?? 1;
if (args.includes('push')) {
  assert.ok(args.includes('credential.helper=!gh auth git-credential'));
  assert.ok(args.includes(${JSON.stringify(`--force-with-lease=${ref}:${options.baseSha}`)}));
  assert.equal(run(['push', 'origin', ${JSON.stringify(`${competing}:${ref}`)}]), 0);
}
process.exit(run(args));
`);
  await assert.rejects(publisher.pushFix(options), /stale info/);
  assert.equal(git(remote, "rev-parse", ref), competing);
});

test("blocks invalid refs, local paths and non-allowlisted repositories and push destinations", async (t) => {
  const { publisher, options, repoDir } = await localRepo(t);
  for (const invalid of ["main", "refs/heads/casefile/job", "casefile/../main", "casefile/job:main", "casefile/-option"]) {
    await assert.rejects(publisher.pushFix({ ...options, branch: invalid }), /branch under casefile/);
  }
  await assert.rejects(publisher.pushFix({ ...options, repoDir: "relative" }), /absolute local path/);
  await assert.rejects(publisher.pushFix({ ...options, expectedHead: "HEAD" }), /full lowercase commit SHA/);
  await assert.rejects(publisher.ensureDraftPr({ ...draft, repo: "upstream/project" }), /not allowlisted/);
  await assert.rejects(publisher.ensureDraftPr({ ...draft, repo: "crew/../project" }), /owner\/name/);
  await assert.rejects(publisher.ensureDraftPr({ ...draft, branch: "main" }), /branch under casefile/);
  git(repoDir, "remote", "set-url", "--push", "origin", "https://github.com/upstream/project.git");
  await assert.rejects(publisher.pushFix(options), /URLs must match/);
  git(repoDir, "remote", "set-url", "origin", "https://github.com/upstream/project.git");
  await assert.rejects(publisher.pushFix(options), /origin is not an allowlisted/);
});

test("reuses an unrecorded draft, neutralises untrusted text through stdin, and reports a closed PR", async (t) => {
  const { read, change, publisher } = await ghFixture(t);
  await publisher.ensureDraftPr(draft); // Simulate restarting without the returned PR reference.
  const pr = await publisher.ensureDraftPr(draft);
  assert.deepEqual(pr, { repo, number: 2, branch, headSha: head, state: "open", draft: true });
  assert.equal((await read()).creates, 1);
  assert.match((await read()).prs[0]?.body ?? "", /＠org\/team/);
  assert.doesNotMatch((await read()).prs[0]?.body ?? "", /@org|#12|#34/);
  const update = { title: "@somebody", body: "fixes https://github.com/org/repo/issues/5 and &#64;someone" };
  await publisher.updatePr(pr, update);
  await publisher.updatePr(pr, update);
  const state = await read();
  assert.equal(state.patches, 1);
  assert.equal(state.prs[0]?.title, "＠somebody");
  assert.doesNotMatch(state.prs[0]?.body ?? "", /fixes https:|&#64;/);
  await change((state) => { state.prs[0]!.state = "closed"; });
  assert.equal((await publisher.ensureDraftPr(draft)).state, "closed");
  assert.equal((await read()).creates, 1);
  await assert.rejects(publisher.updatePr(pr, update), /closed/);
});

test("markReady uses only an exact, authentic gate pass and rechecks the live PR head", async (t) => {
  const { read, change, publisher } = await ghFixture(t);
  const pr = await publisher.ensureDraftPr(draft);
  const gate = await waitForGate({
    projectKey: "crew_fork", pullRequest: pr.number, headSha: head, timeoutMs: 2_000, pollMs: 5,
    fetch: async () => Response.json({ pullRequests: [{ key: String(pr.number) }] }),
    githubCheck: (sha, signal) => publisher.githubCheck(pr, sha, signal),
  });
  assert.equal(gate.status, "passed");
  await change((state) => { state.app = "sonarqubecloud"; });
  assert.deepEqual(await publisher.githubCheck(pr, head), { headSha: head, status: "passed" });
  await change((state) => { state.app = "other-app"; });
  assert.equal(await publisher.githubCheck(pr, head), undefined);
  await change((state) => { state.app = "sonarcloud"; });
  type StatusOnly = { status: "passed"; headSha: string };
  const statusOnlyIsNotProof: StatusOnly extends Parameters<typeof publisher.markReady>[2] ? never : true = true;
  assert.ok(statusOnlyIsNotProof);
  await assert.rejects(publisher.markReady(pr, head, { ...gate }), /passed gate/);
  await assert.rejects(publisher.markReady({ repo, number: 3 }, head, gate), /passed gate/);
  await assert.rejects(publisher.markReady(pr, other, gate), /passed gate/);
  await change((state) => { state.prs[0]!.head.sha = other; });
  await assert.rejects(publisher.markReady(pr, head, gate), /head has changed/);
  assert.equal(await publisher.githubCheck(pr, other), undefined);
  await change((state) => { state.prs[0]!.head.sha = head; });
  await publisher.markReady(pr, head, gate);
  await publisher.markReady(pr, head, gate);
  assert.equal((await read()).ready, 1);
});
