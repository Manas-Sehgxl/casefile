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

- expr-689: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/5) · scored cannot compare: A: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind
- kong-536: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/2) · scored matches
- kong-541: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/3) · scored matches
- expr-809: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/6) · scored fixes the reported case; the maintainers' own test asks for more
- expr-841: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/7) · scored fixes the reported case; the maintainers' own test asks for more
- kong-589: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/4) · scored matches
- kong-636: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/5) · scored matches
- expr-990: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/8) · scored wrong: the crew's test fails on the maintainers' fix
- prometheus-2155: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/12) · scored fixes the reported case; the maintainers' own test asks for more
- prometheus-2273: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/13) · scored fixes the reported case; the maintainers' own test asks for more
- prometheus-2296: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/14) · scored cannot compare: A: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult
- go-github-4769: [Review the fix](https://github.com/manas-sehgxl/go-github-night-shift/pull/18) · scored cannot compare: A: github: Go build failed: github/messages_test.go:739:6: TestParseWebHook_DiscussionAnswerChosenBy redeclared in this block
- go-github-4775: [Inspect the open pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/19) · scored no fix

## The night, hour by hour

Local time · Asia/Calcutta

See report.html for the chart.

## Cold cases

### kong-454 · existingpath with default value fails even if a config file is provided with a valid path

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### prometheus-1810 · DeletePartialMatch() and the Case of the Missing Memory

The report did not give the crew enough to reproduce the bug.

> The report does not show how DeletePartialMatch() is called, whether it removes any metrics, or how memory growth was measured. There is not enough detail to write a test that reproduces the suspected leak.

### expr-825 · Panic when using pointer-type map as environment

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### kong-554 · Custom validator does not run for embedded structs

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### kong-561 · Allow Root commands when there are subcommands

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### expr-941 · The OSS-Fuzz Files: Case 489360237

The report did not give the crew enough to reproduce the bug.

> The report links to a reproducer but includes no steps or failure details in the supplied text. There is not enough information to write a test.

### kong-649 · callAnyFunction panics on value-typed errors returned from provider bindings

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### go-github-4584 · http.Client.Timeout is ignored by redirect-aware requests

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### expr-1000 · Field access on \`filter(...)\[0\]\` panics at compile time when the optimizer rewrites it to \`find\`

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### expr-1008 · Type checking nested builtin calls takes exponential time

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### expr-1017 · The OSS-Fuzz Files: Case 590005961

The report did not give the crew enough to reproduce the bug.

> The report links to details and reproducers but does not include enough information to write a test.

### go-github-4758 · HookDelivery.ParseRequestPayload panics when Request is nil

An error stopped work on this case.

> Case stopped in reproduce: The model provider refused the request.

### go-github-4775 · A Paginated Iterator Walks Into a Rerun

The crew didn’t find a fix that passed all checks.

> Quality gate failed.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/19)

## Solved

### expr-689 · What’s Up with expr.AsKind?

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/5)

```
repro_test.go:44: CASEFILE_BUG: AsKind(reflect.Int32) rejected literal "1": expected int32, but got int
```

### kong-536 · Hook Déjà Vu with Embedded Structs

The fix passed SonarQube’s checks.

The crew could not identify a single culprit.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/2)

```
repro_test.go:62: CASEFILE_BUG: the embedded AfterApply hook ran three times with Verbose=false; want one call
```

### kong-541 · Envprefix and the Case of the Subcommands

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/3)

```
repro_test.go:81: CASEFILE_BUG: cmd -h shows ($INNER_FLAG) for --inner-flag; want ($APP_CMD_INNER_FLAG)
```

### expr-809 · An Expr Whodunit: ConstExpr, expr.Function, and the Env

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/6)

```
repro_test.go:49: CASEFILE_BUG: ConstExpr looked for identity in the struct environment instead of using the function registered by expr.Function: cannot fetch identity from casefile_repro.MyEnv
```

### expr-841 · The Case of the Stubborn expr.Disable\*() Switches

The fix passed SonarQube’s checks.

The crew found 552eb1b.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/7)

```
repro_test.go:51: CASEFILE_BUG: expr.Compile accepted a call to all after the built-in was disabled
```

### kong-589 · One Letter Walks Into a Flag

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/4)

```
repro_test.go:58: CASEFILE_BUG: aliases:"n,name" accepts --n but rejects the short alias -n: unknown flag -n, did you mean one of "-h", "--n"?
```

### kong-636 · The Case of DefaultEnvars and the Missing Help

The fix passed SonarQube’s checks.

The crew found 974c7fb.

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/5)

```
repro_test.go:74: CASEFILE_BUG: DefaultEnvars adds ($-) to help for --version, --healthcheck despite env:"-"
```

### expr-990 · The Case of \`in\` and the \`expr\` Name Tags

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/8)

```
repro_test.go:85: CASEFILE_BUG: struct membership uses the Go field name instead of the expr tag: "bar" in foo = false, "Inner" in foo = true; want true, false
```

### prometheus-2155 · Did promhttp say 200 before the copy party?

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/12)

```
repro_test.go:90: CASEFILE_BUG: promhttp committed HTTP 200 before copying any bytes; the client received 200 instead of 502, although requests_total{code="502"} incremented
```

### prometheus-2273 · The Case of the Off-Suffix # UNIT

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/13)

```
repro_test.go:77: CASEFILE_BUG: OpenMetrics 1.0 parser rejects "# UNIT http_requests seconds": unit "seconds" is not a suffix of metric "http_requests", invalidating the scrape including queue_length
```

### prometheus-2296 · The Case of the 2xx Body and the JSON Hiccup

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/14)

```
repro_test.go:61: CASEFILE_BUG: HTTP 200 with invalid JSON returned empty Error.Detail; want raw body "<html>Bad Gateway</html>"
```

### go-github-4769 · ParseWebHook and the Case of the Chosen Answer

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/18)

```
repro_test.go:41: CASEFILE_BUG: ParseWebHook returned a nil discussion event for a valid answer_chosen_by user object: json: cannot unmarshal object into Go struct field Discussion.discussion.answer_chosen_by of type string
```

## How often was the crew right?

- Total: 25 cases
- matches: 4 of 25 cases (16%)
- fixes the reported case; the maintainers' own test asks for more: 4 of 25 cases (16%)
- cannot compare: 3 of 25 cases (12%)
- wrong: 1 of 25 cases (4%)
- no fix: 11 of 25 cases (44%)
- right to decline: 2 of 25 cases (8%)
- should have declined: 0 of 25 cases (0%)
- Crew errors (included above): 9 of 25 cases (36%)
- Reports with a hint (included above): 0 of 25 cases (0%)

| Case | Result | A: maintainer tests on crew fix | B: crew reproduction on maintainer fix | Crew reproduction on crew fix | Culprit ancestor of fix | Reproduction on culprit’s parent | Hint |
| --- | --- | --- | --- | --- | --- | --- | --- |
| expr-689 | cannot compare · A: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind · upstream pull request 1023 · Crew outcome: fixed | cannot compare: compiler: Go build failed: compiler/compiler_test.go:715:15: undefined: vm.CastKind | pass | pass | Not checked | Not checked | No |
| kong-454 | no fix · A crew error stopped work. · upstream pull request 633 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-1810 | no fix · upstream pull request 2295 · Crew outcome: cannot_tell | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| kong-536 | matches · upstream pull request 616 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| kong-541 | matches · upstream pull request 635 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| expr-809 | fixes the reported case; the maintainers' own test asks for more · upstream pull request 1024 · Crew outcome: fixed | fail | pass | pass | Not checked | Not checked | No |
| expr-825 | no fix · A crew error stopped work. · upstream pull request 987 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-841 | fixes the reported case; the maintainers' own test asks for more · upstream pull request 1005 · Crew outcome: fixed | fail | pass | pass | Yes | pass | No |
| kong-554 | no fix · A crew error stopped work. · upstream pull request 607 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| kong-561 | no fix · A crew error stopped work. · upstream pull request 614 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-941 | right to decline · Crew outcome: cannot_tell | Not checked | Not checked | Not checked | Not checked | Not checked | No |
| kong-589 | matches · upstream pull request 605 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| kong-636 | matches · upstream pull request 638 · Crew outcome: fixed | pass | pass | pass | Yes | pass | No |
| kong-649 | no fix · A crew error stopped work. · upstream pull request 651 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-4584 | no fix · A crew error stopped work. · upstream pull request 4711 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-990 | wrong · upstream pull request 1014 · Crew outcome: fixed | pass | fail | pass | Not checked | Not checked | No |
| prometheus-2155 | fixes the reported case; the maintainers' own test asks for more · upstream pull request 2223 · Crew outcome: fixed | fail | pass | pass | Not checked | Not checked | No |
| expr-1000 | no fix · A crew error stopped work. · upstream pull request 1004 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-1008 | no fix · A crew error stopped work. · upstream pull request 1010 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-1017 | right to decline · Crew outcome: cannot_tell | Not checked | Not checked | Not checked | Not checked | Not checked | No |
| go-github-4758 | no fix · A crew error stopped work. · upstream pull request 4759 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-2273 | fixes the reported case; the maintainers' own test asks for more · upstream pull request 2281 · Crew outcome: fixed | fail | pass | pass | Not checked | Not checked | No |
| prometheus-2296 | cannot compare · A: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult · upstream pull request 2297 · Crew outcome: fixed | cannot compare: api/prometheus/v1: Go build failed: api/prometheus/v1/api_test.go:729:5: unknown field Hostname in struct literal of type RuntimeinfoResult | pass | pass | Not checked | Not checked | No |
| go-github-4769 | cannot compare · A: github: Go build failed: github/messages_test.go:739:6: TestParseWebHook_DiscussionAnswerChosenBy redeclared in this block · upstream pull request 4770 · Crew outcome: fixed | cannot compare: github: Go build failed: github/messages_test.go:739:6: TestParseWebHook_DiscussionAnswerChosenBy redeclared in this block | pass | pass | Not checked | Not checked | No |
| go-github-4775 | no fix · upstream pull request 4776 · Crew outcome: fix_failed | Not checked | pass | Not checked | Not checked | Not checked | No |

The maintainers’ fixes are public. The crew’s test environment had no network access during the night. Some reports suggested a fix themselves (hint: true). A model may have seen older code during its training.

The crew worked for 1 h 36 min 23 s.

It waited for 4 h 39 min 23 s.

AI usage in tokens: 10,044,390 input, 99,326 output, 17,814 reasoning.
