import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import type { TestContext } from "node:test";
import { executable } from "./fake-gh.ts";
import { resolveProgram } from "../src/programs.ts";
import { loadNightConfig } from "../src/night-config.ts";

export function loadFixtureConfig(root: string): ReturnType<typeof loadNightConfig> {
  const cwd = process.cwd();
  process.chdir(root);
  try { return loadNightConfig("casefile.config.json"); }
  finally { process.chdir(cwd); }
}

const shared = String.raw`
const assert = require('node:assert/strict');
const { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
const count = (name) => appendFileSync(join(__dirname, 'calls'), name + '\n', { flush: true });
const mode = readFileSync(join(__dirname, 'mode'), 'utf8');
const flag = (key) => args[args.indexOf(key) + 1];
const output = (value) => console.log(JSON.stringify(value));
`;

const tirion = shared + String.raw`
const provider = process.env.TIRION_BUILD_PROVIDER_PROFILE ?? null;
const model = process.env.TIRION_BUILD_BASE_MODEL ?? null;
if (args[0] === 'doctor') {
  assert.deepEqual(args, ['doctor', '--probe', '--only', 'probe:' + provider, '--no-update-check', '--no-repo-profile', '--json']);
  appendFileSync(join(__dirname, 'model-checks'), provider + '/' + model + '\n', { flush: true });
  return output({ data: { checks: [{ name: 'probe:' + provider, status: mode === 'missing-model-sign-in' ? 'warn' : 'ok' }] } });
}
const prompt = readFileSync(0, 'utf8');
const name = prompt.startsWith('Reporter:') ? 'reporter' : prompt.startsWith('Reproducer:') ? 'reproduce' : prompt.startsWith('Fixer:') ? 'fix' : prompt.includes('Independently compare') ? 'challenge' : 'read';
const worker = name === 'reproduce' || name === 'fix';
if (provider) {
  assert.equal(process.env.TIRION_ROUTING_ENABLED, '0');
  assert.equal(flag('--mode'), 'build');
  assert.ok(args.includes('--no-subagents'));
}
if (!worker) assert.equal(flag('--deny-tool'), '*');
appendFileSync(join(__dirname, 'model-calls'), JSON.stringify([name, provider, model]) + '\n', { flush: true });
if (name === 'reporter') appendFileSync(join(__dirname, 'reporter-calls'), 'one\n', { flush: true });
else count(name);
const counts = readFileSync(join(__dirname, 'calls'), 'utf8').trim().split('\n');
const attempts = counts.filter((entry) => entry === name).length;
if (name === 'fix' && mode === 'gate-unavailable') assert.match(prompt, /History unknown:.*6 untestable releases/);
const later = name === 'read' && prompt.includes('Later report');
if (mode === 'refused-' + name && !later) {
  const error = 'cyber_policy: flagged /home/private/token';
  output({ exit_classification: 'failure', error });
  process.exit(75);
}
if (!later && ((mode === 'infra-always' && name === 'read') || (mode === 'infra-once' && name === 'challenge' && attempts === 1))) {
  output({ exit_classification: 'failure', error: 'connection setup failed: /home/private/token' });
  process.exit(1);
}
if (mode === 'limit' && name === 'read' && attempts === 1) {
  output({ exit_classification: 'failure', error: 'quota exhausted; resets in 14m' });
  process.exit(1);
}
let result = name === 'reporter' ? JSON.stringify({ title: 'The case of the wrong answer' }) : 'done';
if (name === 'read') result = JSON.stringify({ decision: mode === 'decline' || later ? 'cannot_tell' : 'actionable', reason: 'detail', expected: 'one', actual: 'zero', snippet: '' });
if (name === 'challenge') result = JSON.stringify({ verdict: mode === 'infra-once' ? 'unsure' : mode === 'disputed' ? 'different_bug' : 'same_bug', reason: 'checked the claimed behavior' });
if (worker) {
  assert.ok(!args.includes('--allow-network'));
  assert.ok(args.includes('web*') && args.includes('mcp*'));
  assert.equal(process.env.GOPROXY, 'off');
  const dir = mode === 'submodule' ? 'go' : '.';
  if (name === 'reproduce' && mode !== 'no-file') {
    if (mode === 'submodule') assert.match(prompt, /The Go module is in go\/\. Create go\/casefile_repro\/repro_test\.go/);
    mkdirSync(join(dir, 'casefile_repro'));
    writeFileSync(join(dir, 'casefile_repro/repro_test.go'), 'package casefile_repro\nimport "example.invalid/fixture"\nfunc TestCasefileRepro(t *testing.T) { /* CASEFILE_BUG: symptom */ }\n');
  }
  if (name === 'fix') {
    if (mode === 'late-fail' && attempts === 2) assert.match(prompt, /library_test\.go lines 730-760/);
    assert.ok(prompt.includes("Fix the library's underlying cause, not just the inputs in the reproduction. You may add library tests."));
    writeFileSync(join(dir, 'library.go'), 'package fixture\nconst Bug = false // attempt ' + attempts + '\n');
    if (mode === 'tamper') writeFileSync('library_test.go', 'package fixture\n// disabled\n');
  }
}
const envelope = { session_id: 'fake', exit_classification: 'success', final_text: result, usage: { session: { input_tokens: 3, output_tokens: 2 } } };
if (worker && ['happy', 'no-file', 'tamper'].includes(mode)) {
  Object.assign(envelope, { session_id: 'sess_x', exit_code: 1, exit_classification: 'incomplete',
    outcome: { status: 'incomplete', reason: 'recovery_exhausted' }, stop_reason: 'end_turn' });
  process.exitCode = 1;
}
writeFileSync(flag('--result-file'), JSON.stringify(envelope), { flush: true });
output(envelope);
`;

const podman = shared + String.raw`
assert.equal(flag('--network'), args.includes('download') ? 'bridge' : 'none');
if (!args.includes('download')) assert.ok(args.includes('GOPROXY=off'));
const repo = flag('-v').slice(0, -':/work'.length);
const work = mode === 'submodule' ? '/work/go' : '/work';
assert.equal(flag('-w'), work);
const dir = join(repo, work.slice('/work'.length));
if (mode === 'submodule') {
  assert.match(readFileSync(join(dir, 'go.mod'), 'utf8'), /=> \.\.\/lib\/sibling/);
  assert.match(readFileSync(join(repo, 'lib/sibling/go.mod'), 'utf8'), /module example.invalid\/sibling/);
  const revision = /\/\/ (\w+)/.exec(readFileSync(join(repo, 'lib/sibling/go.mod'), 'utf8'))?.[1];
  if (args.includes('download')) count('sibling:' + revision);
  if (args.at(-1) === './casefile_repro') assert.match(readFileSync(join(dir, 'casefile_repro/repro_test.go'), 'utf8'), /CASEFILE_BUG:/);
}
if (args.includes('download')) {
  const mod = /\/\/ (\w+)/.exec(readFileSync(join(dir, 'go.mod'), 'utf8'))?.[1] ?? 'head';
  const sum = require('node:fs').existsSync(join(dir, 'go.sum')) ? readFileSync(join(dir, 'go.sum'), 'utf8').trim() : '-';
  count('download:' + mod + ':' + sum);
  if (mod === 'failure') process.exitCode = 1;
  return;
}
const library = readFileSync(join(dir, 'library.go'), 'utf8');
const bad = library.includes('Bug = true');
if (args.includes('vet')) {
  count('vet');
  assert.deepEqual(args.slice(-3), ['vet', '-json', './...']);
  if (library.includes('broken vet build')) {
    console.error('# example.invalid/fixture\n./library.go:3:1: undefined: missing');
    process.exitCode = 1;
  } else if (mode === 'dry' || mode === 'limit' || mode === 'submodule') {
    const diagnostic = (line) => ({ posn: (bad ? work + '/' : './') + 'library_test.go:' + line + ':3', message: 'old problem' });
    const findings = [diagnostic(bad ? 10 : 20)];
    if (library.includes('attempt 1')) findings.push(diagnostic(21));
    console.error(JSON.stringify({ 'example.invalid/fixture': { structtag: findings } }, null, '\t'));
  } else console.error('{}');
  return;
}
if (args.includes('-run')) {
  const Test = flag('-run').slice(1, -1);
  const regression = Test !== 'TestCasefileRepro';
  const Package = 'example.invalid/fixture' + (regression ? '' : '/casefile_repro');
  if (regression) {
    assert.equal(Test, 'TestWrongAnswer_1000');
    assert.equal(args.at(-1), '.');
    const source = readFileSync(join(dir, 'casefile_1000_test.go'), 'utf8');
    assert.match(source, /^package fixture_test\n/);
    assert.ok(source.includes('func ' + Test + '('));
  }
  count((regression ? 'verify' : 'repro') + ':' + (bad ? 'bad' : 'good'));
  output({ Action: 'run', Package, Test });
  if (!bad && !regression && mode === 'gate-unavailable') {
    output({ Action: 'build-fail', Package, FailedBuild: Package });
    process.exitCode = 1;
    return;
  }
  if (bad && mode !== 'no-repro') output({ Action: 'output', Package, Test, Output: 'CASEFILE_BUG: fake symptom' });
  output({ Action: bad ? 'fail' : 'pass', Package, Test });
  process.exitCode = bad ? 1 : 0;
} else {
  count('suite:' + (bad ? 'bad' : 'good'));
  output({ Action: 'pass', Package: 'example.invalid/fixture' });
}
`;

const gh = shared + String.raw`
const prPath = join(__dirname, 'pr.json');
const remote = () => JSON.parse(readFileSync(join(__dirname, 'remote.json'), 'utf8'));
const read = () => { try { return JSON.parse(readFileSync(prPath, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
const save = (pr) => { writeFileSync(prPath + '.tmp', JSON.stringify(pr), { flush: true }); renameSync(prPath + '.tmp', prPath); };
const pr = read();
if (pr) pr.head.sha = remote().sha;
if (args[0] === 'auth') { console.log('fake-token'); return; }
if (args[0] === 'pr') {
  count('ready');
  assert.equal(pr.draft, true);
  pr.draft = false;
  return save(pr);
}
const [method, endpoint] = args.slice(4, 6);
const repo = 'crew/fixture';
if (endpoint === 'repos/' + repo) {
  if (mode === 'missing-github') process.exit(1);
  if (mode === 'missing-app') count('preflight-repo');
  return output({ full_name: repo, default_branch: 'main', fork: mode !== 'upstream' });
}
if (endpoint === 'repos/' + repo + '/git/ref/heads/main') return output({ object: { sha: 'a'.repeat(40) } });
if (endpoint === 'repos/' + repo + '/commits/' + 'a'.repeat(40) + '/check-suites') {
  if (mode === 'unknown-app') process.exit(1);
  if (mode === 'missing-app') count('preflight-suites');
  return output([{ check_suites: [{ app: { slug: mode === 'missing-app' ? 'another-app' : 'sonarqubecloud' } }] }]);
}
if (method === 'GET' && endpoint.endsWith('/pulls')) {
  const old = { number: 1, draft: false, state: 'closed', base: { repo: { full_name: repo } },
    head: { ref: 'casefile/sample-1000', repo: { full_name: repo }, sha: 'a'.repeat(40) } };
  const head = args.find((arg) => arg.startsWith('head='));
  return output([[old, pr].filter((row) => row && head === 'head=crew:' + row.head.ref)]);
}
if (method === 'GET' && endpoint.endsWith('/pulls/2')) return output(pr);
if (method === 'POST') {
  count('draft');
  assert.ok(!pr);
  const { head, title, body } = JSON.parse(readFileSync(0, 'utf8'));
  const row = { number: 2, draft: true, state: 'open', title, body, base: { repo: { full_name: repo } },
    head: { ref: head, repo: { full_name: repo }, sha: remote().sha } };
  save(row);
  return output(row);
}
if (method === 'PATCH') {
  count('patch');
  Object.assign(pr, JSON.parse(readFileSync(0, 'utf8')));
  save(pr);
  return output(pr);
}
assert.fail(args.join(' '));
`;

function localGit(repoDir: string, realGit: string) {
  const run = (...args: string[]) => execFileSync(realGit, args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = (text: string) => {
    run("add", ".");
    run("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-gpg-sign", "-qm", text);
    return run("rev-parse", "HEAD");
  };
  return { run, commit };
}

let seedDir: string | undefined;
after(async () => { if (seedDir) await rm(seedDir, { recursive: true, force: true }); });

async function seedRepo(realGit: string) {
  const repoDir = await mkdtemp(join(tmpdir(), "casefile-test-seed-"));
  seedDir = repoDir;
  const { run, commit } = localGit(repoDir, realGit);
  run("init", "-qb", "main", "--template=");
  await writeFile(join(repoDir, "go.mod"), "module example.invalid/fixture\n\ngo 1.22\n");
  await writeFile(join(repoDir, "library.go"), "package fixture\nconst Bug = false\n");
  await writeFile(join(repoDir, "library_test.go"), "package fixture\n");
  const good = commit("good");
  run("tag", "v1.0.0");
  await writeFile(join(repoDir, "library.go"), "package fixture\nconst Bug = true\n");
  const culprit = commit("regression");
  await writeFile(join(repoDir, "other"), "unchanged\n");
  const headSha = commit("head");
  run("branch", "casefile/sample-1000", headSha);
  return { repoDir, good, culprit, headSha };
}

let seed: ReturnType<typeof seedRepo> | undefined;

export async function fixture(t: TestContext, mode: string, publish: boolean) {
  const realGit = resolveProgram("git");
  const base = await (seed ??= seedRepo(realGit));
  const root = await mkdtemp(join(tmpdir(), "casefile-night-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repoDir = join(root, "repo");
  const reportsDir = join(root, "reports");
  const { headSha, culprit } = base;
  const { run, commit } = localGit(repoDir, realGit);
  await Promise.all([cp(base.repoDir, repoDir, { recursive: true }), mkdir(reportsDir)]);
  if (mode === "gate-unavailable") {
    for (let i = 1; i <= 5; i++) run("tag", `v1.${i}.0`, base.good);
    run("tag", "v2.0.0");
  }
  await writeFile(join(reportsDir, "1000.json"), JSON.stringify({ number: 1000, title: "Wrong answer", body: "Expected one but got zero", createdAt: "2026-01-01T00:00:00Z" }));
  if (mode.startsWith("infra-") || mode.startsWith("refused-")) {
    await writeFile(join(reportsDir, "1001.json"), JSON.stringify({ number: 1001, title: "Later report", body: "No detail", createdAt: "2026-01-02T00:00:00Z" }));
  }
  await writeFile(join(root, "mode"), mode);
  await Promise.all([executable(root, "tirion", tirion), executable(root, "podman", podman), executable(root, "gh", gh)]);
  const config = join(root, "casefile.config.json");
  await writeFile(config, JSON.stringify({ targets: [{ name: "sample", repoDir, headSha, githubRepo: "crew/fixture", sonarProjectKey: "fixture", reportsDir }],
    publish, ...(mode.startsWith("late-") && { minHours: mode === "late-none" ? 1.5 : 0.5 }), executables: { tirion: join(root, "tirion"), podman: join(root, "podman"), gh: join(root, "gh"), git: realGit },
    timeouts: { askMs: 12_000, workMs: 18_000, goMs: 12_000, gateMs: 1_500, pollMs: 20 },
  }));
  return { root, config, culprit, commit, git: run, repoDir, state: join(root, ".casefile", "cases", "sample-1000", "case.json") };
}
