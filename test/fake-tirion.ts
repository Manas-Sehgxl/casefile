import { delimiter, join } from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { TestContext } from "node:test";

const source = String.raw`
const { spawn } = require('node:child_process');
const { readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
if (flag('--prompt') !== '-' || flag('--format') !== 'result-json' || !args.includes('--in-process')) process.exit(2);
const prompt = readFileSync(0, 'utf8');
const response = {
  schema_version: 1, outcome: { status: 'completed' }, exit_code: 0, exit_classification: 'success',
  session_id: 'sess_fake', final_text: prompt,
  usage: { session: { input_tokens: 12, output_tokens: 8, reasoning_output_tokens: 2 } },
};
const fail = (error, code = 1, classification = 'failure') => {
  console.log(JSON.stringify({ schema_version: 1, outcome: { status: 'failed' }, exit_code: code, exit_classification: classification, error }));
  process.exitCode = code;
};
if (prompt === 'disconnect') return fail('reconnect attempts exhausted', 75, 'connection_lost');
if (prompt === 'plan limit') return fail('quota exhausted; resets in 14m');
if (prompt === 'generic error') return fail('configuration broke');
if (prompt === 'cyber policy') return fail('cyber_policy: private text', 75);
if (prompt === 'flagged stderr') { console.error('REQUEST_FLAGGED: private text'); process.exit(1); }
if (prompt === 'malformed') return console.log('not JSON');
if (prompt === 'no usage') response.usage = {};
if (prompt === 'environment') response.final_text = JSON.stringify(process.env);
if (prompt === 'inspect schema') {
  response.final_text = JSON.stringify({ schema: JSON.parse(flag('--output-schema')), mode: flag('--mode'), cwd: process.cwd() });
}
if (prompt === 'wait forever') {
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 500)'], { stdio: 'inherit' });
  writeFileSync(join(process.cwd(), 'pids'), JSON.stringify([process.pid, grandchild.pid]));
  setInterval(() => {}, 500);
  return;
}
if (prompt.startsWith('Continue this conversation')) {
  if (flag('--mode') !== 'ask' || flag('--deny-tool') !== '*' || readdirSync('.').length !== 0) {
    return fail('expected an empty cwd in Ask mode with no tools');
  }
  const messages = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
  const question = messages.findLast((message) => message.role === 'user');
  const system = messages.find((message) => message.role === 'system');
  if (!system?.content.includes('Answer directly.')) return fail('missing agent instructions');
  writeFileSync(join(__dirname, 'agent-cwd'), process.cwd());
  response.final_text = 'fake answer: ' + question.content;
}
console.log(JSON.stringify(response));
`;

export async function fakeTirion(t: TestContext): Promise<{ cwd: string; bin: string }> {
  const bin = await mkdtemp(join(tmpdir(), "casefile-fake-"));
  t.after(() => rm(bin, { recursive: true, force: true }));
  const cwd = join(bin, "workspace");
  await mkdir(cwd);
  await writeFile(join(bin, "tirion"), `#!${process.execPath}\n${source}`, { mode: 0o700 });
  const oldPath = process.env.PATH;
  process.env.PATH = [bin, oldPath].filter(Boolean).join(delimiter);
  t.after(() => {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  });
  return { cwd, bin };
}
