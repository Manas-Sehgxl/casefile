# 12 bugs fixed, 13 still at large

Night of 20 December 2026

The crew read 25 bug reports.

12 fixes are ready for your review.

## How the crew found 552eb1b among 29 commits

Before narrowing the search, the crew checked v1.17.8 and v1.17.7.

- 28 left · a9ac10f: Passed
- 14 left · f0176e7: Passed
- 7 left · 552eb1b: Reproduced the bug
- 3 left · 391930f: Passed
- 2 left · 75a31bc: Passed

### expr-841

- Commit: [552eb1b](https://github.com/manas-sehgxl/expr-night-shift/commit/552eb1baa42c6d65a9de22f65b2922fdc145541f)
- Disable check for missing predicate during parseing
- 14 February 2026
- The option logs that all is disabled, but compilation succeeds and the expression evaluates to false.
- The fix passed SonarQube’s checks.

### Failing test

TestCasefileRepro

```
repro_test.go:51: CASEFILE_BUG: expr.Compile accepted a call to all after the built-in was disabled
```

### See the test

```
package casefile_repro

import (
	"fmt"
	"testing"
	"time"

	"github.com/expr-lang/expr"
	"github.com/expr-lang/expr/conf"
)

func TestCasefileRepro(t *testing.T) {
	const query = `all(sandboxes, .Name startsWith 'frontend')`
	env := map[string]interface{}{
		"sandboxes": []struct{ Name string }{{Name: "backend"}},
	}

	type result struct {
		setupErr   error
		compileErr error
	}
	done := make(chan result, 1)
	go func() {
		var r result
		finished := false
		defer func() {
			if !finished {
				r.setupErr = fmt.Errorf("unexpected panic or abort: %v", recover())
			}
			done <- r
		}()

		if _, err := expr.Compile(query, expr.Env(env)); err != nil {
			r.setupErr = fmt.Errorf("compile with all enabled: %w", err)
		} else {
			_, r.compileErr = expr.Compile(query, expr.Env(env), expr.Option(func(c *conf.Config) {
				c.Disabled["all"] = true
			}))
		}
		finished = true
	}()

	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	select {
	case r := <-done:
		if r.setupErr != nil {
			t.Fatal(r.setupErr)
		}
		if r.compileErr == nil {
			t.Fatal("CASEFILE_BUG: expr.Compile accepted a call to all after the built-in was disabled")
		}
	case <-timer.C:
		t.Fatal("timed out waiting for expr.Compile")
	}
}

```

## Needs you

- expr-689: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/5) · Can’t compare: A: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind
- kong-536: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/2) · Matches the maintainers
- kong-541: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/3) · Matches the maintainers
- expr-809: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/6) · Partly matches
- expr-841: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/7) · Partly matches
- kong-589: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/4) · Matches the maintainers
- kong-636: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/5) · Matches the maintainers
- expr-990: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/8) · Check first: the crew's test fails on the maintainers' fix
- prometheus-2155: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/12) · Partly matches
- prometheus-2273: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/13) · Partly matches
- prometheus-2296: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/14) · Can’t compare: A: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult
- go-github-4769: [Review the fix](https://github.com/manas-sehgxl/go-github-night-shift/pull/18) · Can’t compare: A: github: Go build failed: github/messages_test.go:739:6: TestParseWebHook_DiscussionAnswerChosenBy redeclared in this block
- go-github-4775: [Inspect the open pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/19) · Not fixed

## The night, hour by hour

Local time · Asia/Calcutta

See report.html for the chart.

## Cold cases

### kong-454 · existingpath with default value fails even if a config file is provided with a valid path

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “Parsing succeeds because the JSON config sets `path` to `somefile`, which exists.” Instead, it observed “Parsing fails in `Reset` before config resolution because Kong tries to stat the missing default `myfile`.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### prometheus-1810 · DeletePartialMatch() and the Case of the Missing Memory

The report did not give the crew enough to reproduce the bug.

> The report does not show how DeletePartialMatch() is called, whether it removes any metrics, or how memory growth was measured. There is not enough detail to write a test that reproduces the suspected leak.

- **Situation:** Declined: the report did not give enough to reproduce.
- **Background:** The report expected “The reporter wants expired metrics to be deleted and asks whether deletion frees the memory they used.” Instead, it observed “The reporter suspects a memory leak on the API server but has not established that DeletePartialMatch() is the cause.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Read.
- **Recommendation:** Ask the reporter for what is missing: the report does not show how DeletePartialMatch() is called, whether it removes any metrics, or how memory growth was measured. There is not enough detail to write a test that reproduces the suspected leak.

### expr-825 · Panic when using pointer-type map as environment

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “Compiling `foo > 0` with a non-nil pointer to a map as the environment should succeed without panicking.” Instead, it observed “Compilation panics in conf.Env with `reflect: call of reflect.Value.Len on ptr to non-array Value`.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### kong-554 · Custom validator does not run for embedded structs

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “Kong invokes the custom validator for an embedded struct.” Instead, it observed “The custom validator does not run for the embedded struct in the reported reproduction.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### kong-561 · Allow Root commands when there are subcommands

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “Running `./myapp` with no arguments calls the root `Run()` and prints `This is the root command`. Running `./myapp sub-cmd1` still calls the first subcommand.” Instead, it observed “Running `./myapp` with no arguments fails with `myapp: error: expected one of "sub-cmd1", "sub-cmd2"` instead of calling the root `Run()`.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### expr-941 · The OSS-Fuzz Files: Case 489360237

The report did not give the crew enough to reproduce the bug.

> The report links to a reproducer but includes no steps or failure details in the supplied text. There is not enough information to write a test.

- **Situation:** Declined: the report did not give enough to reproduce.
- **Background:** The report did not say what should happen. It observed “OSS-Fuzz reported a bug, but the report does not describe the failure.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Read. The scorer agreed that the report should be declined.
- **Recommendation:** Ask the reporter for what is missing: the report links to a reproducer but includes no steps or failure details in the supplied text. There is not enough information to write a test.

### kong-649 · callAnyFunction panics on value-typed errors returned from provider bindings

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “The provider's struct-valued error is returned to the caller without a panic.” Instead, it observed “The report says callAnyFunction calls reflect.Value.IsNil on the struct-valued error and panics.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### go-github-4584 · http.Client.Timeout is ignored by redirect-aware requests

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “The helper honors the configured HTTP client timeout while leaving the first redirect response unfollowed.” Instead, it observed “The helper calls the transport directly with the caller's context, bypassing the configured client timeout. The transport can remain blocked past 10 ms.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### expr-1000 · Field access on `filter(...)[0]` panics at compile time when the optimizer rewrites it to `find`

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “With the default optimizer, `filter(L, true)[0].X` and `filter(L, true)[-1].X` should compile and evaluate to 1 and 2, respectively.” Instead, it observed “Both expressions return a compile error reporting a nil pointer dereference. The direct `find` and `findLast` expressions return 1 and 2, and the first `filter` expression returns 1 with optimization disabled.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### expr-1008 · Type checking nested builtin calls takes exponential time

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “Type-checking nested calls to an overloaded builtin should scale linearly with nesting depth rather than rechecking the same argument subtree for each overload.” Instead, it observed “On v1.17.7, compiling nested replace calls rose from 695 µs at depth 10 to 993 ms at depth 20, while the registered equivalent took 53 µs at depth 20. The report says v1.18.0 behaves the same and that one production compile exhausted server memory.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### expr-1017 · The OSS-Fuzz Files: Case 590005961

The report did not give the crew enough to reproduce the bug.

> The report links to details and reproducers but does not include enough information to write a test.

- **Situation:** Declined: the report did not give enough to reproduce.
- **Background:** The report did not say what should happen. It observed “OSS-Fuzz reported a bug, but the report does not describe the failure.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Read. The scorer agreed that the report should be declined.
- **Recommendation:** Ask the reporter for what is missing: the report links to details and reproducers but does not include enough information to write a test.

### go-github-4758 · HookDelivery.ParseRequestPayload panics when Request is nil

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

- **Situation:** Stopped at Reproduce: the model provider refused the request.
- **Background:** The report expected “ParseRequestPayload returns a non-nil error without panicking when the receiver or its Request is nil.” Instead, it observed “ParseRequestPayload panics with a nil pointer dereference. With a non-nil receiver and nil Request, the panic occurs at d.Request.RawPayload.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### go-github-4775 · A Paginated Iterator Walks Into a Rerun

The crew didn’t find a fix that passed all checks.

> Quality gate failed.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/19)

- **Situation:** Not fixed. SonarQube rejected the fix three times; the draft pull request stays open.
- **Background:** The report expected “Both traversals of the same sequence return \[1 2\].” Instead, it observed “The first traversal returns \[1 2\]; the second returns \[2\]. A fresh sequence returns \[1 2\].” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate failed after three attempts. The scorer found no fix to compare.
- **Recommendation:** Open the draft and resolve the SonarQube finding it names.

## Solved

### expr-689 · What’s Up with expr.AsKind?

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/5)

```
repro_test.go:44: CASEFILE_BUG: AsKind(reflect.Int32) rejected literal "1": expected int32, but got int
```

- **Situation:** Fixed. Pull request #5 is ready for review.
- **Background:** The report expected “The example expects expr.AsKind(reflect.Int32) to let the expression "1" compile and evaluate to int32(1).” Instead, it observed “Compilation fails with `expected int32, but got int`, so expr.Run is never called.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

### kong-536 · Hook Déjà Vu with Embedded Structs

The fix passed SonarQube’s checks.

The crew could not identify a single culprit.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/2)

```
repro_test.go:62: CASEFILE_BUG: the embedded AfterApply hook ran three times with Verbose=false; want one call
```

- **Situation:** Fixed. Pull request #2 is ready for review.
- **Background:** The report expected “The single declared AfterApply hook runs once.” Instead, it observed “AfterApply runs three times, printing `Verbose is set to false` each time.” The crew could not identify a single culprit.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### kong-541 · Envprefix and the Case of the Subcommands

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/3)

```
repro_test.go:81: CASEFILE_BUG: cmd -h shows ($INNER_FLAG) for --inner-flag; want ($APP_CMD_INNER_FLAG)
```

- **Situation:** Fixed. Pull request #3 is ready for review.
- **Background:** The report expected “`cmd -h` lists `$APP_CMD_INNER_FLAG` for `--inner-flag`.” Instead, it observed “`cmd -h` lists `$INNER_FLAG` for `--inner-flag`, while `--top-flag` correctly lists `$APP_TOP_FLAG`.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### expr-809 · An Expr Whodunit: ConstExpr, expr.Function, and the Env

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/6)

```
repro_test.go:49: CASEFILE_BUG: ConstExpr looked for identity in the struct environment instead of using the function registered by expr.Function: cannot fetch identity from casefile_repro.MyEnv
```

- **Situation:** Fixed. Pull request #6 is ready for review.
- **Background:** The report expected “expr.ConstExpr("identity") recognizes identity registered through expr.Function, even though identity is not defined in the environment struct, and compilation does not panic.” Instead, it observed “The report says expr.ConstExpr looks up identity only in the environment and panics when it was registered solely through expr.Function.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix covers the reported bug, but the maintainers’ test asks for more.
- **Recommendation:** Review it; the maintainers' own test asks for more than the report did.

### expr-841 · The Case of the Stubborn `expr.Disable*()` Switches

The fix passed SonarQube’s checks.

The crew found 552eb1b.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/7)

```
repro_test.go:51: CASEFILE_BUG: expr.Compile accepted a call to all after the built-in was disabled
```

- **Situation:** Fixed. Pull request #7 is ready for review.
- **Background:** The report expected “expr.Compile returns an error when the expression calls the disabled built-in all.” Instead, it observed “The option logs that all is disabled, but compilation succeeds and the expression evaluates to false.” History points to commit 552eb1b (“Disable check for missing predicate during parseing”) from 14 February 2026.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix covers the reported bug, but the maintainers’ test asks for more.
- **Recommendation:** Review it; the maintainers' own test asks for more than the report did.

### kong-589 · One Letter Walks Into a Flag

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/4)

```
repro_test.go:58: CASEFILE_BUG: aliases:"n,name" accepts --n but rejects the short alias -n: unknown flag -n, did you mean one of "-h", "--n"?
```

- **Situation:** Fixed. Pull request #4 is ready for review.
- **Background:** The report expected “With `aliases:"n,name"`, `-n` is accepted as a short alias.” Instead, it observed “The parser treats `n` as a long alias and requires `--n`.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### kong-636 · The Case of DefaultEnvars and the Missing Help

The fix passed SonarQube’s checks.

The crew found 974c7fb.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/5)

```
repro_test.go:74: CASEFILE_BUG: DefaultEnvars adds ($-) to help for --version, --healthcheck despite env:"-"
```

- **Situation:** Fixed. Pull request #5 is ready for review.
- **Background:** The report expected “As in Kong 1.15.0, default help should show the flag descriptions without an environment-variable hint for flags tagged env:"-".” Instead, it observed “In Kong 1.16.0, default help appends `($-)` to the descriptions of both `--version` and `--healthcheck`.” History points to commit 974c7fb (“support the env tag on positional arguments (#601)”) from 19 May 2026.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### expr-990 · The Case of `in` and the `expr` Name Tags

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/8)

```
repro_test.go:85: CASEFILE_BUG: struct membership uses the Go field name instead of the expr tag: "bar" in foo = false, "Inner" in foo = true; want true, false
```

- **Situation:** Fixed. Pull request #8 is ready for review.
- **Background:** The report expected “If struct membership follows the expr tag, "bar" in foo returns true and "Inner" in foo returns false.” Instead, it observed “"bar" in foo returns false and "Inner" in foo returns true. Meanwhile, foo.bar evaluates to map\[\] and foo.Inner fails to compile.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix did not match the maintainers’ fix: the crew’s test fails on the maintainers’ fix.
- **Recommendation:** Check that the crew understood the bug before merging; its test fails on the maintainers' fix.

### prometheus-2155 · Did promhttp say 200 before the copy party?

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/12)

```
repro_test.go:90: CASEFILE_BUG: promhttp committed HTTP 200 before copying any bytes; the client received 200 instead of 502, although requests_total{code="502"} incremented
```

- **Situation:** Fixed. Pull request #12 is ready for review.
- **Background:** The report expected “If the source returns an error before any bytes are copied, promhttp should leave the response status uncommitted so that the handler's subsequent http.Error can send HTTP 502, as it does without instrumentation.” Instead, it observed “Without instrumentation, the client receives HTTP 502. With promhttp instrumentation, ReadFrom commits HTTP 200 before copying, so the client receives HTTP 200 even though the counter records code="502".” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix covers the reported bug, but the maintainers’ test asks for more.
- **Recommendation:** Review it; the maintainers' own test asks for more than the report did.

### prometheus-2273 · The Case of the Off-Suffix # UNIT

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/13)

```
repro_test.go:77: CASEFILE_BUG: OpenMetrics 1.0 parser rejects "# UNIT http_requests seconds": unit "seconds" is not a suffix of metric "http_requests", invalidating the scrape including queue_length
```

- **Situation:** Fixed. Pull request #13 is ready for review.
- **Background:** The report expected “Prometheus can parse the OpenMetrics 1.0.0 response and retain the unrelated queue_length metric.” Instead, it observed “The handler emits `# UNIT http_requests seconds`. The parser rejects it because `seconds` is not a suffix of `http_requests`. The reported test reproduces the parse error; the report cites the scrape loop to explain why that error discards the entire scrape.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix covers the reported bug, but the maintainers’ test asks for more.
- **Recommendation:** Review it; the maintainers' own test asks for more than the report did.

### prometheus-2296 · The Case of the 2xx Body and the JSON Hiccup

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/14)

```
repro_test.go:61: CASEFILE_BUG: HTTP 200 with invalid JSON returned empty Error.Detail; want raw body "<html>Bad Gateway</html>"
```

- **Situation:** Fixed. Pull request #14 is ready for review.
- **Background:** The report expected “When a 200 OK response contains invalid JSON, apiClientImpl.Do returns an \*Error with Type ErrBadResponse and Detail equal to the raw response body.” Instead, it observed “The returned error has Type ErrBadResponse and a JSON decoding message, but Detail is empty.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

### go-github-4769 · ParseWebHook and the Case of the Chosen Answer

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/18)

```
repro_test.go:41: CASEFILE_BUG: ParseWebHook returned a nil discussion event for a valid answer_chosen_by user object: json: cannot unmarshal object into Go struct field Discussion.discussion.answer_chosen_by of type string
```

- **Situation:** Fixed. Pull request #18 is ready for review.
- **Background:** The report expected “ParseWebHook returns a non-nil discussion event and no error when answer_chosen_by is a user object.” Instead, it observed “ParseWebHook returns a nil event and the error: json: cannot unmarshal object into Go struct field .discussion.answer_chosen_by of type string.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

## How often was the crew right?

This night was not pre-registered.

- Total: 25 cases
- Matches the maintainers: 4 of 25 cases (16%)
- Partly matches: 4 of 25 cases (16%)
- Can’t compare: 3 of 25 cases (12%)
- Wrong: 1 of 25 cases (4%)
- Not fixed: 11 of 25 cases (44%)
- Right to decline: 2 of 25 cases (8%)
- Should have declined: 0 of 25 cases (0%)
- Crew errors (included above): 9 of 25 cases (36%)
- Reports with a hint (included above): 0 of 25 cases (0%)

| Case | Result | A: maintainer tests on crew fix | B: crew reproduction on maintainer fix | Crew reproduction on crew fix | Culprit ancestor of fix | Reproduction on culprit’s parent | Hint |
| --- | --- | --- | --- | --- | --- | --- | --- |
| expr-689 | Can’t compare · A: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind · upstream pull request 1023 · Crew outcome: fixed | cannot compare: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind | pass | pass | Not checked | Not checked | No |
| kong-454 | Not fixed · A crew error stopped work. · upstream pull request 633 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-1810 | Not fixed · upstream pull request 2295 · Crew outcome: cannot_tell | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| kong-536 | Matches the maintainers · upstream pull request 616 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| kong-541 | Matches the maintainers · upstream pull request 635 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| expr-809 | Partly matches · upstream pull request 1024 · Crew outcome: fixed | fail | pass | pass | Not checked | Not checked | No |
| expr-825 | Not fixed · A crew error stopped work. · upstream pull request 987 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-841 | Partly matches · upstream pull request 1005 · Crew outcome: fixed | fail | pass | pass | Yes | pass | No |
| kong-554 | Not fixed · A crew error stopped work. · upstream pull request 607 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| kong-561 | Not fixed · A crew error stopped work. · upstream pull request 614 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-941 | Right to decline · Crew outcome: cannot_tell | Not checked | Not checked | Not checked | Not checked | Not checked | No |
| kong-589 | Matches the maintainers · upstream pull request 605 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| kong-636 | Matches the maintainers · upstream pull request 638 · Crew outcome: fixed | pass | pass | pass | Yes | pass | No |
| kong-649 | Not fixed · A crew error stopped work. · upstream pull request 651 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-4584 | Not fixed · A crew error stopped work. · upstream pull request 4711 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-990 | Wrong · upstream pull request 1014 · Crew outcome: fixed | pass | fail | pass | Not checked | Not checked | No |
| prometheus-2155 | Partly matches · upstream pull request 2223 · Crew outcome: fixed | fail | pass | pass | Not checked | Not checked | No |
| expr-1000 | Not fixed · A crew error stopped work. · upstream pull request 1004 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-1008 | Not fixed · A crew error stopped work. · upstream pull request 1010 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-1017 | Right to decline · Crew outcome: cannot_tell | Not checked | Not checked | Not checked | Not checked | Not checked | No |
| go-github-4758 | Not fixed · A crew error stopped work. · upstream pull request 4759 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-2273 | Partly matches · upstream pull request 2281 · Crew outcome: fixed | fail | pass | pass | Not checked | Not checked | No |
| prometheus-2296 | Can’t compare · A: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult · upstream pull request 2297 · Crew outcome: fixed | cannot compare: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult | pass | pass | Not checked | Not checked | No |
| go-github-4769 | Can’t compare · A: github: Go build failed: github/messages_test.go:739:6: TestParseWebHook_DiscussionAnswerChosenBy redeclared in this block · upstream pull request 4770 · Crew outcome: fixed | cannot compare: github: Go build failed: github/messages_test.go:739:6: TestParseWebHook_DiscussionAnswerChosenBy redeclared in this block | pass | pass | Not checked | Not checked | No |
| go-github-4775 | Not fixed · upstream pull request 4776 · Crew outcome: fix_failed | Not checked | pass | Not checked | Not checked | Not checked | No |

The maintainers’ fixes are public. The crew’s test environment had no network access during the night. Some reports suggested a fix themselves (hint: true). A model may have seen older code during its training.

The crew worked for 1 h 36 min 23 s.

It waited for 4 h 39 min 23 s.

AI usage in tokens: 10,044,390 input, 99,326 output, 17,814 reasoning.
