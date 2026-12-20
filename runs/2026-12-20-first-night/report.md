# 12 bugs fixed&#44; 13 still at large

Night of 20 December 2026

The crew read 25 bug reports&#46;

12 fixes are ready for your review&#46;

## How the crew found 552eb1b among 29 commits

Before narrowing the search&#44; the crew checked v1&#46;17&#46;8 and v1&#46;17&#46;7&#46;

- 28 left · a9ac10f&#58; Passed
- 14 left · f0176e7&#58; Passed
- 7 left · 552eb1b&#58; Reproduced the bug
- 3 left · 391930f&#58; Passed
- 2 left · 75a31bc&#58; Passed

### expr&#45;841

- Commit: [552eb1b](https://github.com/manas-sehgxl/expr-night-shift/commit/552eb1baa42c6d65a9de22f65b2922fdc145541f)
- Disable check for missing predicate during parseing
- 14 February 2026
- The option logs that all is disabled&#44; but compilation succeeds and the expression evaluates to false&#46;
- The fix passed SonarQube’s checks&#46;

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

- expr&#45;689: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/5)
- kong&#45;536: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/2)
- kong&#45;541: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/3)
- expr&#45;809: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/6)
- expr&#45;841: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/7)
- kong&#45;589: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/4)
- kong&#45;636: [Review the fix](https://github.com/manas-sehgxl/kong-night-shift/pull/5)
- expr&#45;990: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/8)
- prometheus&#45;2155: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/12)
- prometheus&#45;2273: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/13)
- prometheus&#45;2296: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/14)
- go&#45;github&#45;4769: [Review the fix](https://github.com/manas-sehgxl/go-github-night-shift/pull/18)
- go&#45;github&#45;4775: [Inspect the open pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/19)

## The night, hour by hour

Local time · Asia&#47;Calcutta

See report.html for the chart.

## Cold cases

### kong&#45;454 · existingpath with default value fails even if a config file is provided with a valid path

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### prometheus&#45;1810 · DeletePartialMatch&#40;&#41; and the Case of the Missing Memory

The report did not give the crew enough to reproduce the bug&#46;

> The report does not show how DeletePartialMatch&#40;&#41; is called&#44; whether it removes any metrics&#44; or how memory growth was measured&#46; There is not enough detail to write a test that reproduces the suspected leak&#46;

### expr&#45;825 · Panic when using pointer&#45;type map as environment

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### kong&#45;554 · Custom validator does not run for embedded structs

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### kong&#45;561 · Allow Root commands when there are subcommands

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### expr&#45;941 · The OSS&#45;Fuzz Files&#58; Case 489360237

The report did not give the crew enough to reproduce the bug&#46;

> The report links to a reproducer but includes no steps or failure details in the supplied text&#46; There is not enough information to write a test&#46;

### kong&#45;649 · callAnyFunction panics on value&#45;typed errors returned from provider bindings

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### go&#45;github&#45;4584 · http&#46;Client&#46;Timeout is ignored by redirect&#45;aware requests

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### expr&#45;1000 · Field access on &#96;filter&#40;&#46;&#46;&#46;&#41;&#91;0&#93;&#96; panics at compile time when the optimizer rewrites it to &#96;find&#96;

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### expr&#45;1008 · Type checking nested builtin calls takes exponential time

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### expr&#45;1017 · The OSS&#45;Fuzz Files&#58; Case 590005961

The report did not give the crew enough to reproduce the bug&#46;

> The report links to details and reproducers but does not include enough information to write a test&#46;

### go&#45;github&#45;4758 · HookDelivery&#46;ParseRequestPayload panics when Request is nil

An error stopped work on this case&#46;

> Case stopped in reproduce&#58; The model provider refused the request&#46;

### go&#45;github&#45;4775 · A Paginated Iterator Walks Into a Rerun

The crew didn’t find a fix that passed all checks&#46;

> Quality gate failed&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/19)

## Solved

### expr&#45;689 · What’s Up with expr&#46;AsKind&#63;

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/5)

```
repro_test.go:44: CASEFILE_BUG: AsKind(reflect.Int32) rejected literal "1": expected int32, but got int
```

### kong&#45;536 · Hook Déjà Vu with Embedded Structs

The fix passed SonarQube’s checks&#46;

The crew could not identify a single culprit&#46;

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/2)

```
repro_test.go:62: CASEFILE_BUG: the embedded AfterApply hook ran three times with Verbose=false; want one call
```

### kong&#45;541 · Envprefix and the Case of the Subcommands

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/3)

```
repro_test.go:81: CASEFILE_BUG: cmd -h shows ($INNER_FLAG) for --inner-flag; want ($APP_CMD_INNER_FLAG)
```

### expr&#45;809 · An Expr Whodunit&#58; ConstExpr&#44; expr&#46;Function&#44; and the Env

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/6)

```
repro_test.go:49: CASEFILE_BUG: ConstExpr looked for identity in the struct environment instead of using the function registered by expr.Function: cannot fetch identity from casefile_repro.MyEnv
```

### expr&#45;841 · The Case of the Stubborn expr&#46;Disable&#42;&#40;&#41; Switches

The fix passed SonarQube’s checks&#46;

The crew found 552eb1b&#46;

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/7)

```
repro_test.go:51: CASEFILE_BUG: expr.Compile accepted a call to all after the built-in was disabled
```

### kong&#45;589 · One Letter Walks Into a Flag

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/4)

```
repro_test.go:58: CASEFILE_BUG: aliases:"n,name" accepts --n but rejects the short alias -n: unknown flag -n, did you mean one of "-h", "--n"?
```

### kong&#45;636 · The Case of DefaultEnvars and the Missing Help

The fix passed SonarQube’s checks&#46;

The crew found 974c7fb&#46;

[Pull request](https://github.com/manas-sehgxl/kong-night-shift/pull/5)

```
repro_test.go:74: CASEFILE_BUG: DefaultEnvars adds ($-) to help for --version, --healthcheck despite env:"-"
```

### expr&#45;990 · The Case of &#96;in&#96; and the &#96;expr&#96; Name Tags

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/8)

```
repro_test.go:85: CASEFILE_BUG: struct membership uses the Go field name instead of the expr tag: "bar" in foo = false, "Inner" in foo = true; want true, false
```

### prometheus&#45;2155 · Did promhttp say 200 before the copy party&#63;

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/12)

```
repro_test.go:90: CASEFILE_BUG: promhttp committed HTTP 200 before copying any bytes; the client received 200 instead of 502, although requests_total{code="502"} incremented
```

### prometheus&#45;2273 · The Case of the Off&#45;Suffix &#35; UNIT

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/13)

```
repro_test.go:77: CASEFILE_BUG: OpenMetrics 1.0 parser rejects "# UNIT http_requests seconds": unit "seconds" is not a suffix of metric "http_requests", invalidating the scrape including queue_length
```

### prometheus&#45;2296 · The Case of the 2xx Body and the JSON Hiccup

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/14)

```
repro_test.go:61: CASEFILE_BUG: HTTP 200 with invalid JSON returned empty Error.Detail; want raw body "<html>Bad Gateway</html>"
```

### go&#45;github&#45;4769 · ParseWebHook and the Case of the Chosen Answer

The fix passed SonarQube’s checks&#46;

The bug appeared in the oldest release the crew could test&#46;

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/18)

```
repro_test.go:41: CASEFILE_BUG: ParseWebHook returned a nil discussion event for a valid answer_chosen_by user object: json: cannot unmarshal object into Go struct field Discussion.discussion.answer_chosen_by of type string
```

## How often was the crew right?

- Total&#58; 25 cases
- matches&#58; 4 of 25 cases &#40;16&#37;&#41;
- fixes the report&#44; differs from the maintainers&#58; 4 of 25 cases &#40;16&#37;&#41;
- cannot compare&#58; 3 of 25 cases &#40;12&#37;&#41;
- wrong&#58; 1 of 25 cases &#40;4&#37;&#41;
- no fix&#58; 11 of 25 cases &#40;44&#37;&#41;
- right to decline&#58; 2 of 25 cases &#40;8&#37;&#41;
- should have declined&#58; 0 of 25 cases &#40;0&#37;&#41;
- Crew errors &#40;included above&#41;&#58; 9 of 25 cases &#40;36&#37;&#41;
- Reports with a hint &#40;included above&#41;&#58; 0 of 25 cases &#40;0&#37;&#41;

| Case | Result | A&#58; maintainer tests on crew fix | B&#58; crew reproduction on maintainer fix | Crew reproduction on crew fix | Culprit ancestor of fix | Reproduction on culprit’s parent | Hint |
| &#45;&#45;&#45; | &#45;&#45;&#45; | &#45;&#45;&#45; | &#45;&#45;&#45; | &#45;&#45;&#45; | &#45;&#45;&#45; | &#45;&#45;&#45; | &#45;&#45;&#45; |
| expr&#45;689 | cannot compare · A&#58; compiler&#58; Go build failed&#58; compiler&#47;compiler&#95;test&#46;go&#58;715&#58;15&#58; undefined&#58; vm&#46;CastKind · upstream pull request 1023 · Crew outcome&#58; fixed | cannot compare&#58; compiler&#58; Go build failed&#58; compiler&#47;compiler&#95;test&#46;go&#58;715&#58;15&#58; undefined&#58; vm&#46;CastKind | pass | pass | Not checked | Not checked | No |
| kong&#45;454 | no fix · A crew error stopped work&#46; · upstream pull request 633 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| prometheus&#45;1810 | no fix · upstream pull request 2295 · Crew outcome&#58; cannot&#95;tell | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| kong&#45;536 | matches · upstream pull request 616 · Crew outcome&#58; fixed | pass | pass | pass | Not checked | Not checked | No |
| kong&#45;541 | matches · upstream pull request 635 · Crew outcome&#58; fixed | pass | pass | pass | Not checked | Not checked | No |
| expr&#45;809 | fixes the report&#44; differs from the maintainers · upstream pull request 1024 · Crew outcome&#58; fixed | fail | pass | pass | Not checked | Not checked | No |
| expr&#45;825 | no fix · A crew error stopped work&#46; · upstream pull request 987 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| expr&#45;841 | fixes the report&#44; differs from the maintainers · upstream pull request 1005 · Crew outcome&#58; fixed | fail | pass | pass | Yes | pass | No |
| kong&#45;554 | no fix · A crew error stopped work&#46; · upstream pull request 607 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| kong&#45;561 | no fix · A crew error stopped work&#46; · upstream pull request 614 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| expr&#45;941 | right to decline · Crew outcome&#58; cannot&#95;tell | Not checked | Not checked | Not checked | Not checked | Not checked | No |
| kong&#45;589 | matches · upstream pull request 605 · Crew outcome&#58; fixed | pass | pass | pass | Not checked | Not checked | No |
| kong&#45;636 | matches · upstream pull request 638 · Crew outcome&#58; fixed | pass | pass | pass | Yes | pass | No |
| kong&#45;649 | no fix · A crew error stopped work&#46; · upstream pull request 651 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| go&#45;github&#45;4584 | no fix · A crew error stopped work&#46; · upstream pull request 4711 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| expr&#45;990 | wrong · upstream pull request 1014 · Crew outcome&#58; fixed | pass | fail | pass | Not checked | Not checked | No |
| prometheus&#45;2155 | fixes the report&#44; differs from the maintainers · upstream pull request 2223 · Crew outcome&#58; fixed | fail | pass | pass | Not checked | Not checked | No |
| expr&#45;1000 | no fix · A crew error stopped work&#46; · upstream pull request 1004 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| expr&#45;1008 | no fix · A crew error stopped work&#46; · upstream pull request 1010 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| expr&#45;1017 | right to decline · Crew outcome&#58; cannot&#95;tell | Not checked | Not checked | Not checked | Not checked | Not checked | No |
| go&#45;github&#45;4758 | no fix · A crew error stopped work&#46; · upstream pull request 4759 · Crew outcome&#58; error | Not checked | cannot compare&#58; No usable saved crew reproduction&#46; | Not checked | Not checked | Not checked | No |
| prometheus&#45;2273 | fixes the report&#44; differs from the maintainers · upstream pull request 2281 · Crew outcome&#58; fixed | fail | pass | pass | Not checked | Not checked | No |
| prometheus&#45;2296 | cannot compare · A&#58; api&#47;prometheus&#47;v1&#58; Go build failed&#58; api&#47;prometheus&#47;v1&#47;api&#95;test&#46;go&#58;729&#58;5&#58; unknown field Hostname in struct literal of type RuntimeinfoResult · upstream pull request 2297 · Crew outcome&#58; fixed | cannot compare&#58; api&#47;prometheus&#47;v1&#58; Go build failed&#58; api&#47;prometheus&#47;v1&#47;api&#95;test&#46;go&#58;729&#58;5&#58; unknown field Hostname in struct literal of type RuntimeinfoResult | pass | pass | Not checked | Not checked | No |
| go&#45;github&#45;4769 | cannot compare · A&#58; github&#58; Go build failed&#58; github&#47;messages&#95;test&#46;go&#58;739&#58;6&#58; TestParseWebHook&#95;DiscussionAnswerChosenBy redeclared in this block · upstream pull request 4770 · Crew outcome&#58; fixed | cannot compare&#58; github&#58; Go build failed&#58; github&#47;messages&#95;test&#46;go&#58;739&#58;6&#58; TestParseWebHook&#95;DiscussionAnswerChosenBy redeclared in this block | pass | pass | Not checked | Not checked | No |
| go&#45;github&#45;4775 | no fix · upstream pull request 4776 · Crew outcome&#58; fix&#95;failed | Not checked | pass | Not checked | Not checked | Not checked | No |

The maintainers’ fixes are public&#46; The crew’s test environment had no network access during the night&#46; Some reports suggested a fix themselves &#40;hint&#58; true&#41;&#46; A model may have seen older code during its training&#46;

The crew worked for 1 h 36 min 23 s&#46;

It waited for 4 h 39 min 23 s&#46;

AI usage in tokens&#58; 10&#44;044&#44;390 input&#44; 99&#44;326 output&#44; 17&#44;814 reasoning&#46;
