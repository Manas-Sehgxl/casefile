export const fakeScorePodman = `
const assert = require('node:assert/strict');
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
const root = args[args.indexOf('-v') + 1].slice(0, -':/work'.length);
const work = args[args.indexOf('-w') + 1];
assert.equal(work, existsSync(join(root, 'sibling/go.mod')) ? '/work/go' : '/work');
const dir = join(root, work.slice('/work'.length));
const state = readFileSync(join(dir, 'state'), 'utf8');
if (work !== '/work') assert.ok(readFileSync(join(dir, 'go.mod'), 'utf8').includes('=> ../sibling'));
if (args.includes('download')) {
  assert.deepEqual(args.slice(-3), ['mod', 'download', 'all']);
  assert.equal(args[args.indexOf('--network') + 1], 'bridge');
  assert.ok(args.includes('GOPROXY=https://proxy.golang.org'));
  assert.ok(args.some(arg => arg.endsWith('/state/go-cache:/cache')));
  appendFileSync(join(__dirname, 'calls'), JSON.stringify([state, 'download']) + '\\n');
  process.exitCode = state === 'failed-download' ? 1 : 0;
  return;
}
assert.equal(args[args.indexOf('--network') + 1], 'none');
assert.ok(args.includes('--pull=never'));
assert.ok(args.includes('GOPROXY=off'));
assert.ok(args.some(arg => arg.endsWith('/state/go-cache:/cache:ro')));
const Package = args.at(-1);
const selector = args[args.indexOf('-run') + 1];
const names = Package === './casefile_repro' ? ['TestCasefileRepro'] : ['TestChanged', 'TestAdded'];
assert.equal(selector, '^(' + names.join('|') + ')$');
appendFileSync(join(__dirname, 'calls'), JSON.stringify([state, Package]) + '\\n');
if (Package === './casefile_repro') {
  const source = readFileSync(join(dir, 'casefile_repro', 'repro_test.go'), 'utf8');
  const module = readFileSync(join(dir, 'go.mod'), 'utf8').split('\\n')[0].slice('module '.length);
  assert.ok(source.includes(JSON.stringify(module + '/lib')));
} else {
  assert.match(readFileSync(join(dir, 'lib', 'lib_test.go'), 'utf8'), /maintainer overlay/);
}
if ((Package === './lib' && state === 'build') || (Package === './casefile_repro' && state.endsWith('-missing'))) {
  console.log(JSON.stringify({ Action: 'build-output', Output: 'lib/lib_test.go:8: undefined: NewAPI <script>' }));
  console.log(JSON.stringify({ Action: 'build-fail', ImportPath: 'example.org/lib' }));
  process.exit(1);
}
if (Package === './lib' && state === 'read-only-cache') {
  console.log(JSON.stringify({ Action: 'build-output', Output: 'lib/lib.go:29:2: open /cache/mod/cache/download/github.com/prometheus/common/@v/v0.74.0.lock: read-only file system' }));
  console.log(JSON.stringify({ Action: 'build-fail', ImportPath: 'example.org/lib' }));
  process.exit(1);
}
if (Package === './casefile_repro' && state === 'offline-lookup') {
  console.error('lib.go:3: module lookup disabled by GOPROXY=off');
  process.exit(1);
}
const failing = Package === './lib' ? state !== 'match' : ['bug', 'wrong', 'maintainer-failing'].includes(state);
for (const Test of names) {
  console.log(JSON.stringify({ Action: 'run', Test, Package }));
  console.log(JSON.stringify({ Action: failing ? 'fail' : 'pass', Test, Package }));
}
process.exitCode = failing ? 1 : 0;
`;
