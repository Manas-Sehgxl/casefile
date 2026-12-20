import assert from "node:assert/strict";
import { test } from "node:test";
import { newVetFindings, vetFindings } from "../src/go-vet.ts";

const run = (output: string, exitCode = 0, timedOut = false) => ({ output, exitCode, timedOut, durationMs: 1 });
const diagnostic = (posn: string, message = "expected 2 values") => ({ posn, message });
const analyzed = (pkg: string, ...findings: ReturnType<typeof diagnostic>[]) => JSON.stringify({ [pkg]: { analyzer: findings } });

test("Go 1.26 vet parses a package with findings and no header", () => {
  const output = `{
	"github.com/alecthomas/kong_test": {
		"structtag": [
			{ "posn": "/work/help_test.go:26:2", "end": "/work/help_test.go:26:15", "message": "struct field tag \u0060required\u0060 not compatible with reflect.StructTag.Get: bad syntax for struct tag pair" },
			{ "posn": "/work/help_test.go:27:2", "message": "struct field tag \u0060arg\u0060 not compatible with reflect.StructTag.Get: bad syntax for struct tag pair" }
		]
	}
}`;
  assert.deepEqual(vetFindings(run(output)), ["required", "arg"].map((tag) => ({
    pkg: "github.com/alecthomas/kong_test", file: "help_test.go", count: 1,
    message: `struct field tag \`${tag}\` not compatible with reflect.StructTag.Get: bad syntax for struct tag pair`,
  })));
});

test("vet compares packages, filenames, messages and counts but not positions", () => {
  const baseline = vetFindings(run(analyzed("example.test/a", diagnostic("./a.go:2:1"))));
  assert.deepEqual(newVetFindings(baseline, vetFindings(run(analyzed("example.test/a", diagnostic("/work/a.go:85:3"))))), []);
  const current = vetFindings(run([
    "go: downloading example.test/dependency v1.0.0", "{}", "# example.test/a",
    analyzed("example.test/a", diagnostic("a.go:85:1"), diagnostic("a.go:86:4"), diagnostic("a.go:87:3", 'found "}" and \\'),
      diagnostic("b.go:1:3")), "# [example.test/b]", analyzed("example.test/b", diagnostic("a.go:5:9")), "{} {}",
  ].join("\n")));
  assert.deepEqual(newVetFindings(baseline, current), [
    "example.test/a a.go: expected 2 values", 'example.test/a a.go: found "}" and \\',
    "example.test/a b.go: expected 2 values", "example.test/b a.go: expected 2 values",
  ]);
});

test("vet rejects build and analyzer errors even when another package produced JSON", () => {
  const build = "{}\n# example.test/a\nvet: ./a.go:1:3: undefined: absent\n./a.go:2:1: another error\n";
  assert.throws(() => vetFindings(run(build, 1)), { message: "go vet did not complete with usable output: vet: ./a.go:1:3: undefined: absent" });
  const analyzer = JSON.stringify({ "example.test/a": { printf: { error: "could not load facts" } } });
  assert.throws(() => vetFindings(run(analyzer)), /usable output: could not load facts/);
});

test("subfolder vet diagnostics use repository-relative paths", () => {
  const output = analyzed("example.test/a", diagnostic("./a.go:1:1"), diagnostic("/work/go/a.go:2:1"), diagnostic("../lib/b.go:3:1"));
  assert.deepEqual(vetFindings(run(output), "go").map(({ file, count }) => [file, count]), [["go/a.go", 2], ["lib/b.go", 1]]);
  assert.throws(() => vetFindings(run("vet: ./a.go:1:3: undefined: absent", 1), "go"), /vet: go\/a.go:1:3/);
});

test("vet distinguishes a clean run from unusable output", () => {
  assert.deepEqual(vetFindings(run("{}\n{}\n")), []);
  for (const result of [run("{}", 1), run(""), run("{invalid}"), run("{"), run("{}", 0, true), run("[casefile: output truncated]")]) {
    assert.throws(() => vetFindings(result), /did not complete with usable output/);
  }
});
