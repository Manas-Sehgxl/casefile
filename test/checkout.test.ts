import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanCheckouts, materializeCheckout, rewriteImports } from "../src/checkout.ts";
import { detectReproModule, modulePath, reproTestName } from "../src/go-source.ts";

const modern = "github.com/expr-lang/expr";
const old = "github.com/antonmedv/expr";
const source = `package casefile_repro_test
// import "${modern}"
import "${modern}"
import (
  alias "${modern}/foo"
  _ "${modern}ish"
  . \`${modern}/bar\`
)
const example = "${modern}"
const fake = \`import "${modern}"\`
// func TestComment(t *testing.T) {}
func TestRepro(t *testing.T) {}
`;

test("rewrites only import specs and respects module boundaries", () => {
  const changed = rewriteImports(source, modern, old);
  assert.equal(changed, source.replace(`\nimport "${modern}"`, `\nimport "${old}"`)
    .replace(`alias "${modern}/foo"`, `alias "${old}/foo"`).replace(`\`${modern}/bar\``, `"${old}/bar"`));
  assert.equal(reproTestName(changed), "TestRepro");
  assert.equal(detectReproModule(changed, modern), old);
  assert.equal(rewriteImports('import "github.com/expr-lang/ex\\x70r"', modern, old), `import "${old}"`);
});

test("reads Go module paths and rejects malformed directives", () => {
  assert.equal(modulePath(`// module ignored\r\n\tmodule\t${modern} // current\r\n`), modern);
  assert.equal(modulePath(`module "github.com/expr-lang/ex\\x70r"// escaped`), modern);
  assert.equal(modulePath(`module \`${old}\``), old);
  assert.equal(modulePath(`module ${" ".repeat(20_000)}\nmodule ${modern}`), modern);
  assert.equal(modulePath(`module "${old}"suffix\nmodule ${modern}`), undefined);
  assert.equal(modulePath("module example.invalid/../outside"), undefined);
});

test("exports parallel isolated archives and removes only stale checkout directories", async (t) => {
  const repoDir = await mkdtemp(join(tmpdir(), "casefile-checkout-"));
  t.after(() => rm(repoDir, { recursive: true, force: true }));
  const checkoutRoot = join(repoDir, "state with spaces");
  function git(...args: string[]): string {
    return execFileSync("git", args, { cwd: repoDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  }
  git("init", "-q", "--template=");
  await writeFile(join(repoDir, "go.mod"), `module "${old}" // previous name\n`);
  git("add", "go.mod");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "commit", "-qm", "initial");
  const sha = git("rev-parse", "HEAD");
  await writeFile(join(repoDir, "go.mod"), `module ${modern}\n`);
  const options = { repoDir, checkoutRoot, sha, repro: { source, modulePath: modern } };
  const [one, two] = await Promise.all([materializeCheckout(options), materializeCheckout(options)]);
  assert.notEqual(one.dir, two.dir);
  assert.equal(one.modulePath, old);
  assert.match(await readFile(join(one.dir, "go.mod"), "utf8"), /antonmedv/);
  assert.equal(await readFile(join(two.dir, "casefile_repro", "repro_test.go"), "utf8"), rewriteImports(source, modern, old));
  assert.equal(git("worktree", "list", "--porcelain").split("worktree ").length, 2);
  const stale = join(checkoutRoot, "checkout-2147483647-AbCd12");
  const foreign = join(checkoutRoot, "other-state");
  await Promise.all([mkdir(stale), mkdir(foreign)]);
  await cleanCheckouts(checkoutRoot);
  await assert.rejects(access(stale), { code: "ENOENT" });
  await Promise.all([access(one.dir), access(two.dir), access(foreign)]);
  await assert.rejects(materializeCheckout({ ...options, sha: "--help" }), /full Git commit SHA/);
});
