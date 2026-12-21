# 14 bugs fixed, 11 still at large

Night of 21 December 2026

The crew read 25 bug reports.

14 fixes are ready for your review.

## How the crew found 840220c among 11 commits

Before narrowing the search, the crew checked v1.15.0, v1.13.0, v1.12.1, v1.12.0, v1.11.0, v1.10.0, v1.9.0, v1.8.1, v1.8.0, v1.7.0, v1.6.1, and v1.6.0.

- 10 left · 3625768: Reproduced the bug
- 5 left · 565ae9b: Passed
- 3 left · 840220c: Reproduced the bug

### kong-536

- Commit: [840220c](https://github.com/manas-sehgxl/kong-night-shift/commit/840220c2ed477d11bf362a32428bc26da7a3051a)
- feat: allow hooks to be declared on embedded fields
- 27 December 2024
- Parsing &amp;Cli{} calls the same hook three times and prints \`Verbose is set to false\` each time.
- The fix passed SonarQube’s checks.

### Failing test

TestCasefileRepro

```
repro_test.go:71: CASEFILE_BUG: twice-embedded VerboseOption.AfterApply ran 3 times with Verbose=false; want exactly once
```

### See the test

```
package casefile_repro

import (
	"fmt"
	"testing"
	"time"

	"github.com/alecthomas/kong"
)

type VerboseOption struct {
	Verbose bool
	calls   *[]bool
}

func (v VerboseOption) AfterApply() error {
	*v.calls = append(*v.calls, v.Verbose)
	return nil
}

type CommonOptions struct {
	VerboseOption
}

func TestCasefileRepro(t *testing.T) {
	type CLI struct {
		CommonOptions
	}
	type result struct {
		calls []bool
		err   error
	}
	done := make(chan result, 1)
	go func() {
		var got result
		defer func() {
			if p := recover(); p != nil {
				got.err = fmt.Errorf("Kong panicked: %v", p)
			}
			done <- got
		}()

		cli := &CLI{}
		cli.calls = &got.calls
		parser, err := kong.New(cli)
		if err != nil {
			got.err = fmt.Errorf("construct parser: %w", err)
			return
		}
		if _, err := parser.Parse(nil); err != nil {
			got.err = fmt.Errorf("parse without arguments: %w", err)
		}
	}()

	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	select {
	case got := <-done:
		if got.err != nil {
			t.Fatal(got.err)
		}
		for _, verbose := range got.calls {
			if verbose {
				t.Fatal("AfterApply saw Verbose=true without a --verbose flag")
			}
		}
		if len(got.calls) == 0 {
			t.Fatal("AfterApply did not run")
		}
		if len(got.calls) > 1 {
			t.Fatalf("CASEFILE_BUG: twice-embedded VerboseOption.AfterApply ran %d times with Verbose=false; want exactly once", len(got.calls))
		}
	case <-timer.C:
		t.Fatal("timed out constructing the Kong parser or parsing without arguments")
	}
}

```

## Needs you

- expr-689: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/9) · scored cannot compare: A: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind
- kong-536: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/6) · scored matches
- kong-541: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/7) · scored matches
- expr-809: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/10) · scored fixes the reported case; the maintainers' own test asks for more
- expr-841: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/12) · scored matches
- kong-554: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/8) · scored cannot compare: A: .: Go build failed: ./kong_test.go:1653:6: TestValidateNestedEmbed redeclared in this block
- kong-561: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/9) · scored matches
- kong-589: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/10) · scored matches
- kong-636: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/11) · scored matches
- expr-990: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/11) · scored wrong: the crew's test fails on the maintainers' fix
- prometheus-2155: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/15) · scored wrong: the maintainers' tests fail on the crew's fix
- prometheus-2296: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/16) · scored cannot compare: A: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult
- go-github-4769: [Review the fix](https://github.com/manas-sehgxl/go-github-night-shift/pull/20) · scored cannot compare: A: github: Go build failed: github/github-accessors_test.go:2577:8: undefined: AnnouncementBanner
- go-github-4775: [Review the fix](https://github.com/manas-sehgxl/go-github-night-shift/pull/21) · scored cannot compare: A: github: Go build failed: github/pulls_test.go:771:3: unknown field BypassRules in struct literal of type PullRequestMergeAsyncRequest

## The night, hour by hour

Local time · Asia/Calcutta

See report.html for the chart.

17:58 · Last activity before the stop

18:10 · Started again

## Supervisor and night restarts

- 15:10 · Started the night.
- 15:10 · Planned crash test: will send SIGKILL to the night process group at 2026-12-21T12:40:29.455Z.
- 18:10 · Sending SIGKILL to the night process group (planned crash test).
- 18:10 · The night was stopped with SIGKILL (planned crash test).
- 18:10 · Started again (restart 1).
- 18:10 · Process stopped at or after 2026-12-21T12:28:25.398Z (last recorded event).
- 21:26 · The night exited with code 0.

## Cold cases

### kong-454 · existingpath with default value fails even if a config file is provided with a valid path

An error stopped work on this case.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “Parsing succeeds using the existing file \`somefile\` specified in the config.” Instead, it observed “Parsing fails in \`Reset\` before config resolution because Kong tries to stat the missing default \`myfile\`.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### prometheus-1810 · DeletePartialMatch() and the Case of the Suspected Memory Leak

The report did not give the crew enough to reproduce the bug.

> The report does not provide a reproducible sequence of metric operations, deletion results, or memory measurements that tie the suspected leak to DeletePartialMatch().

- **Situation:** Declined: the report did not give enough to reproduce.
- **Background:** The report expected “The reporter asks whether DeletePartialMatch() removes expired metrics and saves memory, but does not specify what memory behavior they expect.” Instead, it observed “The reporter observes a suspected memory leak on the API server and has not isolated its cause.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Read.
- **Recommendation:** Ask the reporter for what is missing: the report does not provide a reproducible sequence of metric operations, deletion results, or memory measurements that tie the suspected leak to DeletePartialMatch().

### expr-825 · Panic when using pointer-type map as environment

An error stopped work on this case.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “expr.Compile accepts a non-nil pointer to a map as its environment, dereferencing it before performing map operations.” Instead, it observed “Compilation panics in conf.Env: reflect: call of reflect.Value.Len on ptr to non-array Value”. The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### expr-941 · The Fuzz Files: OSS-Fuzz Issue 489360237

The report did not give the crew enough to reproduce the bug.

> The report links to a reproducer but provides no input, steps, or failure details in the report itself.

- **Situation:** Declined: the report did not give enough to reproduce.
- **Background:** The report expected “Not stated.” Instead, it observed “OSS-Fuzz reported a bug, but the observed behavior is not described.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Read. The scorer agreed that the report should be declined.
- **Recommendation:** Ask the reporter for what is missing: the report links to a reproducer but provides no input, steps, or failure details in the report itself.

### kong-649 · callAnyFunction panics on value-typed errors returned from provider bindings

An error stopped work on this case.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “When the provider is invoked, Kong returns the struct-valued error without panicking.” Instead, it observed “The report says callAnyFunction panics when reflect.Value.IsNil is called on the struct-valued error.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### go-github-4584 · http.Client.Timeout is ignored by redirect-aware requests

An error stopped work on this case.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “The helper honors the configured HTTP client timeout without following the first redirect.” Instead, it observed “The helper calls the transport directly with the caller's context, so the configured 10 ms client timeout does not cancel the request.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### expr-1000 · Field access on \`filter(...)\[0\]\` panics at compile time when the optimizer rewrites it to \`find\`

An error stopped work on this case.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “With the default optimizer, both expressions compile and run without error. Index 0 returns 1 and index -1 returns 2, matching the direct find and findLast calls.” Instead, it observed “Both filter expressions fail during compilation with an invalid memory address or nil pointer dereference error. The direct find and findLast calls work, and the index 0 expression works with optimization disabled.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### expr-1008 · Type checking nested builtin calls takes exponential time

An error stopped work on this case.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “Compile time for nested calls to an overloaded builtin should grow roughly linearly with nesting depth, not exponentially.” Instead, it observed “In v1.17.7, builtin compile time rose from 695 µs at depth 10 to 993.25 ms at depth 20, while the registered-function control took 53 µs at depth 20. The report says v1.18.0 behaves the same.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### expr-1017 · A Fuzz in the Files: OSS-Fuzz 590005961

The report did not give the crew enough to reproduce the bug.

> The report links to an external reproducer but does not include the triggering input, affected API, or observed failure. There is not enough detail in the report to write a test.

- **Situation:** Declined: the report did not give enough to reproduce.
- **Background:** The report expected “Not stated.” Instead, it observed “OSS-Fuzz reported a bug, but the report does not describe the failure.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Read. The scorer agreed that the report should be declined.
- **Recommendation:** Ask the reporter for what is missing: the report links to an external reproducer but does not include the triggering input, affected API, or observed failure. There is not enough detail in the report to write a test.

### go-github-4758 · HookDelivery.ParseRequestPayload panics when Request is nil

An error stopped work on this case.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “ParseRequestPayload returns a non-nil error without panicking when the receiver or its Request is nil.” Instead, it observed “ParseRequestPayload panics with a nil pointer dereference. For a non-nil receiver with a nil Request, the report identifies the access to d.Request.RawPayload.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### prometheus-2273 · promhttp: a # UNIT that is not a name suffix makes Prometheus drop the whole OpenMetrics 1.0 scrape

An error stopped work on this case.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “Prometheus parses the OpenMetrics 1.0 response and retains the unrelated queue_length sample.” Instead, it observed “The handler emits a unit that is not a suffix of the metric family name. Prometheus rejects the response, discards the entire scrape, and reports up = 0.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

## Solved

### expr-689 · What’s Up With expr.AsKind?

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/9)

```
repro_test.go:44: CASEFILE_BUG: Compile("1", AsKind(Int32)) rejected the literal: expected int32, but got int
```

- **Situation:** Fixed. Pull request #9 is ready for review.
- **Background:** The report expected “The reporter expects TryStrToNum\[int32\]("1") to return int32(1) without an error.” Instead, it observed “Compilation fails with "expected int32, but got int". The helper returns 0 and the compile error without evaluating the expression.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

### kong-536 · Hook, Line, and Encore: The Embedded Struct Case

The fix passed SonarQube’s checks.

The crew found 840220c.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/6)

```
repro_test.go:71: CASEFILE_BUG: twice-embedded VerboseOption.AfterApply ran 3 times with Verbose=false; want exactly once
```

- **Situation:** Fixed. Pull request #6 is ready for review.
- **Background:** The report expected “One call to VerboseOption.AfterApply per parse, not additional calls through the embedding structs.” Instead, it observed “Parsing &amp;Cli{} calls the same hook three times and prints \`Verbose is set to false\` each time.” History points to commit 840220c (“feat: allow hooks to be declared on embedded fields”) from 27 December 2024.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### kong-541 · The Case of the Missing envprefix in Subcommands

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/7)

```
repro_test.go:87: CASEFILE_BUG: cmd -h documents $INNER_FLAG for --inner-flag, want $APP_CMD_INNER_FLAG
```

- **Situation:** Fixed. Pull request #7 is ready for review.
- **Background:** The report expected “\`cmd -h\` lists \`$APP_CMD_INNER_FLAG\` for \`--inner-flag\`.” Instead, it observed “\`cmd -h\` lists \`$INNER_FLAG\` for \`--inner-flag\`; \`--top-flag\` correctly shows \`$APP_TOP_FLAG\`.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### expr-809 · ConstExpr and the Function That Skipped the Env

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/10)

```
repro_test.go:51: CASEFILE_BUG: ConstExpr looked up identity in the struct environment despite its registration with expr.Function: cannot fetch identity from casefile_repro.myEnv
```

- **Situation:** Fixed. Pull request #10 is ready for review.
- **Background:** The report expected “expr.ConstExpr("identity") should accept identity registered through expr.Function, so the expression compiles without a panic.” Instead, it observed “Compilation panics because expr.ConstExpr looks for identity in the environment, where it is not defined.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix covers the reported bug, but the maintainers’ test asks for more.
- **Recommendation:** Review it; the maintainers' own test asks for more than the report did.

### expr-841 · The Case of the Rebellious expr.Disable\*() Functions

The fix passed SonarQube’s checks.

The crew found 552eb1b.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/12)

```
repro_test.go:58: CASEFILE_BUG: expr.Compile accepted all(sandboxes, .Name startsWith 'frontend') after all was disabled
```

- **Situation:** Fixed. Pull request #12 is ready for review.
- **Background:** The report expected “expr.Compile returns an error when the expression calls the disabled built-in all.” Instead, it observed “Compilation succeeds despite all being marked disabled, and the expression evaluates to false.” History points to commit 552eb1b (“Disable check for missing predicate during parseing”) from 14 February 2026.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### kong-554 · The Case of the Embedded Struct and the Missing Validator

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/8)

```
repro_test.go:71: CASEFILE_BUG: Kong accepted --value=invalid without calling Validate on the embedded struct
```

- **Situation:** Fixed. Pull request #8 is ready for review.
- **Background:** The report expected “Kong runs the custom validator for the embedded struct in the reproduction.” Instead, it observed “The reporter says the custom validator still does not run with the latest Kong version they tried.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

### kong-561 · Can Root Commands Share the Stage With Subcommands?

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/9)

```
repro_test.go:90: CASEFILE_BUG: myapp with no arguments rejected root Run(): expected one of "sub-cmd1", "sub-cmd2"
```

- **Situation:** Fixed. Pull request #9 is ready for review.
- **Background:** The report expected “Running \`./myapp\` with no arguments calls the root \`Run()\`. Running \`./myapp sub-cmd1\` still calls the subcommand’s \`Run()\`.” Instead, it observed “Running \`./myapp\` with no arguments returns \`myapp: error: expected one of "sub-cmd1", "sub-cmd2"\` instead of calling the root \`Run()\`.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### kong-589 · One Letter, One Dash?

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/10)

```
repro_test.go:72: CASEFILE_BUG: alias n works as --n but is rejected as -n: unknown flag -n, did you mean one of "-h", "--n"?
```

- **Situation:** Fixed. Pull request #10 is ready for review.
- **Background:** The report expected “The single-letter alias \`n\` is accepted as \`-n\`.” Instead, it observed “The alias \`n\` is treated as a long name and requires \`--n\`.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### kong-636 · The Case of DefaultEnvars and 1.16.0’s Help Menu

The fix passed SonarQube’s checks.

The crew found 974c7fb.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/11)

```
repro_test.go:77: CASEFILE_BUG: default help adds ($-) to --version and --healthcheck despite env:"-"
```

- **Situation:** Fixed. Pull request #11 is ready for review.
- **Background:** The report expected “With kong.DefaultEnvars enabled, flags tagged env:"-" appear in default help without an environment-variable suffix.” Instead, it observed “In version 1.16.0, default help appends \`($-)\` to the descriptions of \`--version\` and \`--healthcheck\`. Version 1.15.0 did not.” History points to commit 974c7fb (“support the env tag on positional arguments (#601)”) from 19 May 2026.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### expr-990 · Tag, You’re \`in\`? A Struct Mystery

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/11)

```
repro_test.go:84: CASEFILE_BUG: "bar" in foo = false and "Inner" in foo = true; struct membership uses the Go field name instead of the expr tag
```

- **Situation:** Fixed. Pull request #11 is ready for review.
- **Background:** The report expected “\`"bar" in foo\` returns true and \`"Inner" in foo\` returns false, consistent with field access using the \`expr\` tag.” Instead, it observed “\`"bar" in foo\` returns false and \`"Inner" in foo\` returns true. Field access resolves \`foo.bar\`, but \`foo.Inner\` fails to compile.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix did not match the maintainers’ fix: the crew’s test fails on the maintainers’ fix.
- **Recommendation:** Check that the crew understood the bug before merging; its test fails on the maintainers' fix.

### prometheus-2155 · The Case of promhttp’s Early 200

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/15)

```
repro_test.go:84: CASEFILE_BUG: after a zero-byte upstream copy failure, promhttp sent HTTP 200 instead of 502 while recording code=502
```

- **Situation:** Fixed. Pull request #15 is ready for review.
- **Background:** The report expected “If the source fails before any bytes are copied, the instrumented handler should let http.Error send HTTP 502, matching the uninstrumented handler.” Instead, it observed “The instrumented handler sends HTTP 200 to the client even though the counter records code="502". The uninstrumented handler sends HTTP 502.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix did not match the maintainers’ fix: the maintainers’ tests fail on the crew’s fix.
- **Recommendation:** Check that the crew understood the bug before merging.

### prometheus-2296 · Prometheus and the Case of the Missing JSON Error Detail

The fix passed SonarQube’s checks.

History unknown: no older release could be tested (61 untestable releases).

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/16)

```
repro_test.go:75: CASEFILE_BUG: HTTP 200 with invalid JSON dropped the raw response body from Error.Detail; want "<html>Bad Gateway</html>", got ""
```

- **Situation:** Fixed. Pull request #16 is ready for review.
- **Background:** The report expected “When a 200 OK response contains invalid JSON, apiClientImpl.Do returns ErrBadResponse with Error.Detail set to the raw response body.” Instead, it observed “apiClientImpl.Do returns ErrBadResponse with the JSON decoding error, but Error.Detail is empty.” History unknown: no older release could be tested (61 untestable releases).
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

### go-github-4769 · ParseWebHook and the Case of the Chosen Answer

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/20)

```
repro_test.go:45: CASEFILE_BUG: ParseWebHook returned a nil discussion event because it tried to decode the answer_chosen_by user object as a string: json: cannot unmarshal object into Go struct field Discussion.discussion.answer_chosen_by of type string
```

- **Situation:** Fixed. Pull request #20 is ready for review.
- **Background:** The report expected “ParseWebHook returns a non-nil discussion event and no error when answer_chosen_by is a user object.” Instead, it observed “ParseWebHook returns a nil event and the error: json: cannot unmarshal object into Go struct field .discussion.answer_chosen_by of type string”. The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

### go-github-4775 · The Case of the Iterator’s Missing First Pages

The fix passed SonarQube’s checks.

SonarQube found duplicated lines 4.4% (limit 3%), github/github-iterators.go 289-315. Tirion fixed it, and the later attempt passed.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/21)

```
repro_test.go:98: CASEFILE_BUG: reusing ListIter skipped page 1: second traversal got [2], want [1 2]
```

- **Situation:** Fixed. Pull request #21 is ready for review.
- **Background:** The report expected “Both traversals of the same sequence return \[1 2\].” Instead, it observed “At commit 34137fa, the first traversal returns \[1 2\] and the second returns \[2\]. A fresh sequence returns \[1 2\].” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after two attempts. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

## How often was the crew right?

This night was not pre-registered.

- Total: 25 cases
- matches: 6 of 25 cases (24%)
- fixes the reported case; the maintainers' own test asks for more: 1 of 25 cases (4%)
- cannot compare: 5 of 25 cases (20%)
- wrong: 2 of 25 cases (8%)
- no fix: 9 of 25 cases (36%)
- right to decline: 2 of 25 cases (8%)
- should have declined: 0 of 25 cases (0%)
- Crew errors (included above): 8 of 25 cases (32%)
- Reports with a hint (included above): 0 of 25 cases (0%)

| Case | Result | A: maintainer tests on crew fix | B: crew reproduction on maintainer fix | Crew reproduction on crew fix | Culprit ancestor of fix | Reproduction on culprit’s parent | Hint |
| --- | --- | --- | --- | --- | --- | --- | --- |
| expr-689 | cannot compare · A: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind · upstream pull request 1023 · Crew outcome: fixed | cannot compare: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind | pass | pass | Not checked | Not checked | No |
| kong-454 | no fix · A crew error stopped work. · upstream pull request 633 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-1810 | no fix · upstream pull request 2295 · Crew outcome: cannot_tell | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| kong-536 | matches · upstream pull request 616 · Crew outcome: fixed | pass | pass | pass | Yes | pass | No |
| kong-541 | matches · upstream pull request 635 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| expr-809 | fixes the reported case; the maintainers' own test asks for more · upstream pull request 1024 · Crew outcome: fixed | fail | pass | pass | Not checked | Not checked | No |
| expr-825 | no fix · A crew error stopped work. · upstream pull request 987 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-841 | matches · upstream pull request 1005 · Crew outcome: fixed | pass | pass | pass | Yes | pass | No |
| kong-554 | cannot compare · A: .: Go build failed: ./kong_test.go:1653:6: TestValidateNestedEmbed redeclared in this block · upstream pull request 607 · Crew outcome: fixed | cannot compare: .: Go build failed: ./kong_test.go:1653:6: TestValidateNestedEmbed redeclared in this block | pass | pass | Not checked | Not checked | No |
| kong-561 | matches · upstream pull request 614 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| expr-941 | right to decline · Crew outcome: cannot_tell | Not checked | Not checked | Not checked | Not checked | Not checked | No |
| kong-589 | matches · upstream pull request 605 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| kong-636 | matches · upstream pull request 638 · Crew outcome: fixed | pass | pass | pass | Yes | pass | No |
| kong-649 | no fix · A crew error stopped work. · upstream pull request 651 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-4584 | no fix · A crew error stopped work. · upstream pull request 4711 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-990 | wrong · upstream pull request 1014 · Crew outcome: fixed | pass | fail | pass | Not checked | Not checked | No |
| prometheus-2155 | wrong · upstream pull request 2223; B: Go build failed: prometheus/internal/go_runtime_metrics.go:22:2: open /cache/mod/cache/download/github.com/prometheus/common/`@v/v0`.74.0.lock: read-only file system; Crew fix: Go build failed: casefile_repro/repro_test.go:19:6: readFromRecorder redeclared in this block · Crew outcome: fixed | fail | cannot compare: Go build failed: prometheus/internal/go_runtime_metrics.go:22:2: open /cache/mod/cache/download/github.com/prometheus/common/`@v/v0`.74.0.lock: read-only file system | cannot compare: Go build failed: casefile_repro/repro_test.go:19:6: readFromRecorder redeclared in this block | Not checked | Not checked | No |
| expr-1000 | no fix · A crew error stopped work. · upstream pull request 1004 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-1008 | no fix · A crew error stopped work. · upstream pull request 1010 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-1017 | right to decline · Crew outcome: cannot_tell | Not checked | Not checked | Not checked | Not checked | Not checked | No |
| go-github-4758 | no fix · A crew error stopped work. · upstream pull request 4759 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-2273 | no fix · A crew error stopped work. · upstream pull request 2281 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-2296 | cannot compare · A: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult · upstream pull request 2297 · Crew outcome: fixed | cannot compare: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult | cannot compare: Go build failed: api/prometheus/v1/api.go:29:2: open /cache/mod/cache/download/github.com/prometheus/common/`@v/v0`.74.0.lock: read-only file system | cannot compare: Go build failed: casefile_repro/repro_test.go:16:6: roundTripFunc redeclared in this block | Not checked | Not checked | No |
| go-github-4769 | cannot compare · A: github: Go build failed: github/github-accessors_test.go:2577:8: undefined: AnnouncementBanner · upstream pull request 4770 · Crew outcome: fixed | cannot compare: github: Go build failed: github/github-accessors_test.go:2577:8: undefined: AnnouncementBanner | pass | pass | Not checked | Not checked | No |
| go-github-4775 | cannot compare · A: github: Go build failed: github/pulls_test.go:771:3: unknown field BypassRules in struct literal of type PullRequestMergeAsyncRequest · upstream pull request 4776 · Crew outcome: fixed | cannot compare: github: Go build failed: github/pulls_test.go:771:3: unknown field BypassRules in struct literal of type PullRequestMergeAsyncRequest | pass | pass | Not checked | Not checked | No |

The maintainers’ fixes are public. The crew’s test environment had no network access during the night. Some reports suggested a fix themselves (hint: true). A model may have seen older code during its training.

The crew worked for 1 h 28 min 19 s.

It waited for 4 h 35 min 32 s.

AI usage in tokens: 8,073,284 input, 91,431 output, 19,025 reasoning.

The records don’t show what happened during 12 min 11 s between stops and restarts.
