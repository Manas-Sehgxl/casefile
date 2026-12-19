import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { TestContext } from "node:test";

export async function fakeBin(t: TestContext): Promise<string> {
  const bin = await mkdtemp(join(tmpdir(), "casefile-publisher-"));
  const oldPath = process.env.PATH;
  process.env.PATH = [bin, oldPath].filter(Boolean).join(delimiter);
  t.after(async () => {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    await rm(bin, { recursive: true, force: true });
  });
  return bin;
}

export async function executable(bin: string, name: string, source: string): Promise<void> {
  await writeFile(join(bin, name), `#!${process.execPath}\n${source}`, { mode: 0o700 });
}

export async function fakeGh(bin: string, headSha: string): Promise<string> {
  const stateFile = join(bin, "gh-state.json");
  await writeFile(stateFile, JSON.stringify({ creates: 0, patches: 0, ready: 0, prs: [], checkSha: headSha }));
  await executable(bin, "gh", String.raw`
const assert = require('node:assert/strict');
const { readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const path = join(__dirname, 'gh-state.json');
const state = JSON.parse(readFileSync(path, 'utf8'));
const save = () => {
  const tmp = path + '.' + process.pid;
  writeFileSync(tmp, JSON.stringify(state), { flush: true });
  renameSync(tmp, path);
};
const args = process.argv.slice(2);
const output = (value) => console.log(JSON.stringify(value));
if (args[0] === 'pr') {
  assert.deepEqual(args, ['pr', 'ready', '2', '--repo', 'github.com/crew/fork']);
  assert.equal(state.prs[0].draft, true);
  state.prs[0].draft = false;
  state.ready++;
  return save();
}
assert.deepEqual(args.slice(0, 4), ['api', '--hostname', 'github.com', '--method']);
const [method, endpoint] = args.slice(4, 6);
const repo = 'repos/crew/fork';
const pulls = repo + '/pulls';
const number = pulls + '/2';
const check = /^repos\/crew\/fork\/commits\/([a-f0-9]{40})\/check-runs$/.exec(endpoint);
const readInput = () => {
  assert.deepEqual(args.slice(6), ['--input', '-']);
  return JSON.parse(readFileSync(0, 'utf8'));
};
if (method === 'GET' && endpoint === repo) return output({ default_branch: 'stable', full_name: 'crew/fork' });
if (method === 'GET' && endpoint === number) return output(state.prs[0]);
if (method === 'GET' && endpoint === pulls) {
  for (const arg of ['--paginate', '--slurp', 'state=all', 'head=crew:casefile/job']) assert.ok(args.includes(arg));
  return output([[], state.prs]);
}
if (method === 'GET' && check) {
  assert.ok(args.includes('check_name=SonarCloud Code Analysis'));
  return output([{ check_runs: [{ name: 'SonarCloud Code Analysis', app: { slug: state.app ?? 'sonarcloud' },
    head_sha: state.checkSha, status: 'completed', conclusion: 'success' }] }]);
}
if (method === 'POST' && endpoint === pulls) {
  const { title, body, head, base, draft } = readInput();
  assert.equal(state.prs.length, 0);
  assert.equal(head, 'casefile/job');
  assert.equal(base, 'stable');
  assert.equal(draft, true);
  const pr = { number: 2, draft, state: 'open', title, body, base: { repo: { full_name: 'crew/fork' } },
    head: { ref: head, repo: { full_name: 'crew/fork' }, sha: state.checkSha } };
  state.prs.push(pr);
  state.creates++;
  save();
  return output(pr);
}
if (method === 'PATCH' && endpoint === number) {
  Object.assign(state.prs[0], readInput());
  state.patches++;
  save();
  return output(state.prs[0]);
}
assert.fail('Unexpected fake gh command: ' + args.join(' '));
`);
  return stateFile;
}
