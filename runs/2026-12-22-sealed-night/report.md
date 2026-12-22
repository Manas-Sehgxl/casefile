# Six bugs fixed, 12 still at large

Night of 22 December 2026

The crew read 18 bug reports.

Six fixes are ready for your review.

## Needs you

- expr-52612b-609: [Review the fix](https://github.com/manas-sehgxl/expr-night-shift/pull/13) · Can’t compare: A: .: Go build failed: ./float32_test.go:11:6: TestFloat32LiteralComparisons redeclared in this block
- prometheus-7d30a8-1619: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/17) · Matches the maintainers
- go-github-af24e3-4457: [Review the fix](https://github.com/manas-sehgxl/go-github-night-shift/pull/23) · Check first: Both cross-checks failed (A and B).
- go-github-284029-4656: [Review the fix](https://github.com/manas-sehgxl/go-github-night-shift/pull/24) · Matches the maintainers
- prometheus-c9b1ba-2199: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/18) · Matches the maintainers
- prometheus-7c6a40-2203: [Review the fix](https://github.com/manas-sehgxl/client-golang-night-shift/pull/19) · Can’t compare: A: prometheus/graphite: Not all selected Go tests ran to a pass or failure (no match, skip, or setup failure).
- go-github-4ef89c-4720: [Inspect the open pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/25) · Matches the maintainers
- go-github-49f1e2-4762: [Inspect the open pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/26) · Matches the maintainers

## The night, hour by hour

Local time · Asia/Calcutta

See report.html for the chart.

05:06 · Last activity before the stop

05:07 · The night was stopped with SIGKILL (planned crash test).

05:07 · Started again — Killed while go-github-284029-4656 was at verify. It carried on from there and finished: fixed.

## Supervisor and night restarts

- 04:42 · Started the night.
- 04:42 · Planned crash test: will send SIGKILL to the night process group at 05:07.
- 05:07 · Sending SIGKILL to the night process group (planned crash test).
- 05:07 · The night was stopped with SIGKILL (planned crash test).
- 05:07 · Started again (restart 1).
- 05:07 · Process stopped at or after 05:06 (last recorded event).
- 11:00 · The night exited with code 0.

## Cold cases

### prometheus-2c6e6c-1258 · Can't use an ObserverVec with promhttp.InstrumentHandlerDuration()

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “The instrumented handler serves the request without panicking and records its duration in the summary.” Instead, it observed “Serving the request panics because \*prometheus.summary does not implement prometheus.ExemplarObserver: it is missing ObserveWithExemplar.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### prometheus-6dc720-1268 · Invalid memory address or nil pointer dereference in prometheus/registry.go:591 (v1.10.0)

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “Gathering metrics should not panic when it encounters the invalid metric.” Instead, it observed “Registry.Gather intermittently panics with a nil pointer dereference in processMetric at prometheus/registry.go:591.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### prometheus-e03749-2064 · panic: invalid memory address or nil pointer dereference in promhttp.HandlerForTransactional.func1

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “The handler completes without panicking, as reported for versions before 1.24.” Instead, it observed “In client_golang v1.24.0, HandlerForTransactional calls URL.Query on the request's nil URL and panics.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### go-github-da8ff8-4484 · bug: Original response body is never closed

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “The original response body is closed when the request returns the 404 error, and the buffered error payload remains readable.” Instead, it observed “The original body is read but never closed; the deferred Close targets the buffered replacement. With a custom transport and a client timeout, the report observed five cancellation goroutines after five 404s, all of which exited at the timeout.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### prometheus-552031-2147 · Registry.Gather: a blocked Metric.Write keeps vec RLock and blocks all WithLabelValues calls

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “WithLabelValues returns for both new and existing label sets while the scrape remains blocked in Metric.Write.” Instead, it observed “Once the gather buffer fills, Collect blocks on send while holding the vector's read lock. A lookup for a new label set waits for the write lock, and subsequent lookups for existing label sets wait behind that writer. Releasing Metric.Write lets the scrape and lookups finish.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### prometheus-f93020-2213 · api/prometheus: Query fails with unexpected value type "string"

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “An instant query for `"foo"` decodes a response with `resultType: "string"` into a `model.String` containing the timestamp and `foo`.” Instead, it observed “`queryResult.UnmarshalJSON` rejects the response with `unexpected value type "string"`.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### go-github-4ef89c-4720 · File mutation methods do not escape paths

The crew couldn’t confirm whether the fix passed SonarQube’s checks.

> Quality gate unavailable: Quality gate timed out. SonarCloud did not identify the analysis commit; no exact-SHA GitHub verdict was available.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/25)

- **Situation:** The crew couldn’t confirm whether the fix passed SonarQube’s checks.
- **Background:** The report expected “CreateFile, UpdateFile, and DeleteFile preserve literal `#`, `?`, and `%` characters in filenames by escaping them in the URL path, as GetContents does.” Instead, it observed “`docs/report#2026.md` is requested as `docs/report`, a `?` in a filename turns the remainder into a query string, and `docs/100%.md` fails with an invalid URL escape error.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro/CreateFile/report#2026.md” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. SonarQube did not return a verdict after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Check the SonarQube result before advancing the fix.

### prometheus-d45663-2228 · prometheus: GetMetricWithLabelValues and DeleteLabelValues panic on a curried vector with label constraints

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “With zero values for the remaining label, GetMetricWithLabelValues returns an inconsistent cardinality error and DeleteLabelValues returns false.” Instead, it observed “Both calls panic with an index-out-of-range error before the label count is validated.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### go-github-d5ae3d-4727 · `CreateUpdateEnvironment` drops `can_admins_bypass` and `prevent_self_review` in the non-Enterprise fallback

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “The fallback preserves fields the plan accepts, including an explicit can_admins_bypass: false on a Team-plan private repository.” Instead, it observed “The retry sends only deployment_branch_policy, dropping both fields. GitHub accepts the retry and returns can_admins_bypass: true.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### go-github-5c5bbe-4731 · Timestamp.UnmarshalJSON fails on JSON null, breaking value Timestamp fields

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “Parsing succeeds, returns a \*github.ReleaseEvent, and leaves Release.CreatedAt at its zero value.” Instead, it observed “Parsing returns a nil event and a time parsing error because Timestamp.UnmarshalJSON attempts to parse JSON null as an RFC3339 timestamp.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

### go-github-49f1e2-4762 · GetBranch returns untyped errors and skips rate-limit handling

The crew couldn’t confirm whether the fix passed SonarQube’s checks.

> Quality gate unavailable: Quality gate timed out. SonarCloud did not identify the analysis commit; no exact-SHA GitHub verdict was available.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/26)

- **Situation:** The crew couldn’t confirm whether the fix passed SonarQube’s checks.
- **Background:** The report expected “With WithRateLimitRedirectionalEndpoints() enabled, GetBranch should return an error that errors.As recognizes as \*RateLimitError for the rate-limited 403. The report proposes leaving the default behavior unchanged.” Instead, it observed “GetBranch returns a plain unexpected-status error for the rate-limited 403 with or without the option. It also reportedly returns a plain error for 404 instead of \*ErrorResponse and skips the client's rate-limit pre-check and state update.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. SonarQube did not return a verdict after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Check the SonarQube result before advancing the fix.

### go-github-cb25f1-4807 · transport: Retry-After is ignored when it is an HTTP-date

The model provider refused this request.

> Case stopped in reproduce: The model provider chatgpt refused the request.

- **Situation:** The model provider refused this request.
- **Background:** The report expected “An abuse-rate-limit 403 with a Retry-After HTTP-date 123 seconds in the future yields RetryAfter = 2m3s.” Instead, it observed “The HTTP-date yields a non-nil RetryAfter of 0s, allowing an immediate retry. The delta-seconds form still yields 2m3s.” The history search was not reached.
- **Assessment:** No test was written; the case stopped at Reproduce.
- **Recommendation:** Reproduce it by hand, or choose another model for this case before the next night (see design/night-models.md).

## Solved

### expr-52612b-609 · Cast IntegerNode to float32 in operations like `f32 == 1.5`

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/expr-night-shift/pull/13)

```
repro_test.go:52: CASEFILE_BUG: "Number == 12.34" returned false with Number set to float32(12.34); want true
```

- **Situation:** Fixed. Pull request #13 is ready for review.
- **Background:** The report expected “Evaluating `Number == 12.34` with `Number` set to `float32(12.34)` returns `true`.” Instead, it observed “The report says evaluation returns `false`.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the maintainers' test does not build on this version.

### prometheus-7d30a8-1619 · DoGetFallback: fallback to GET when POST is forbidden (e.g. when behind a RBAC proxy)

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/17)

```
repro_test.go:89: CASEFILE_BUG: Query returned the POST's HTTP 403 Forbidden without retrying with GET: client_error: client error: 403
```

- **Situation:** Fixed. Pull request #17 is ready for review.
- **Background:** The report expected “When a query POST returns HTTP 403 Forbidden, retry the query with GET and return the successful GET response.” Instead, it observed “DoGetFallback retries on HTTP 405 or 501, but does not retry on HTTP 403.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### go-github-af24e3-4457 · Including an enterprise team as a reviewer for an environment results an unmarshal error

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/23)

```
repro_test.go:68: CASEFILE_BUG: environment unmarshal rejects EnterpriseTeam as a required deployment reviewer: reviewer.Type is *string, not a string of 'User' or 'Team', unable to unmarshal
```

- **Situation:** Fixed. Pull request #23 is ready for review.
- **Background:** The report expected “A GitHub environment with an enterprise team as a deployment reviewer unmarshals successfully.” Instead, it observed “Unmarshalling fails because the library does not recognize the enterprise team reviewer type.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix did not match the maintainers’ fix: the crew’s test fails on the maintainers’ fix.
- **Recommendation:** Check that the crew understood the bug before merging; its test fails on the maintainers' fix.

### go-github-284029-4656 · Rate-limit retry replays a consumed request body for POST/PUT/PATCH

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/go-github-night-shift/pull/24)

```
repro_test.go:135: CASEFILE_BUG: POST retry after a primary rate limit sent "", want original body "{\"name\":\"casefile\"}\n"
```

- **Situation:** Fixed. Pull request #24 is ready for review.
- **Background:** The report expected “The retry sends the original JSON body. If the body cannot be replayed, the client skips the retry and returns the original rate-limit error.” Instead, it observed “The retry clones the request without restoring its consumed body. It can send an empty payload or fail with a ContentLength mismatch.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro/POST” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### prometheus-c9b1ba-2199 · api/prometheus: WithTimeout and WithLookbackDelta send durations the server rejects

The fix passed SonarQube’s checks.

History unknown: no older release could be tested (61 untestable releases).

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/18)

```
repro_test.go:102: CASEFILE_BUG: query sent Go duration strings that Prometheus rejects instead of decimal seconds: timeout="1.5s", want "1.5"; lookback_delta="1µs", want "0.000001"
```

- **Situation:** Fixed. Pull request #18 is ready for review.
- **Background:** The report expected “WithTimeout and WithLookbackDelta should send fractional durations in a format the server accepts, such as decimal seconds.” Instead, it observed “The client sends Go duration strings such as `1.5s` and `1µs`. The server rejects them, for example with `cannot parse "1.5s" to a valid duration`.” History unknown: no older release could be tested (61 untestable releases).
- **Assessment:** The reproduction test “TestCasefileRepro” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The fix matches the maintainers’ fix.
- **Recommendation:** Review and merge if it fits.

### prometheus-7c6a40-2203 · graphite: empty metric registry logs nil as an error and still dials

The fix passed SonarQube’s checks.

The bug appeared in the oldest release the crew could test.

[Pull request](https://github.com/manas-sehgxl/client-golang-night-shift/pull/19)

```
repro_test.go:87: CASEFILE_BUG: ContinueOnError on an empty registry: Push returned <nil>, log="continue on error: <nil>\n", connected=true; want nil, no log, and no connection
```

- **Situation:** Fixed. Pull request #19 is ready for review.
- **Background:** The report expected “When gathering succeeds but returns no metrics, Push returns nil without logging an error or dialing Graphite in either mode.” Instead, it observed “ContinueOnError logs a nil error, attempts to dial Graphite, and returns the connection-refused error in the reproduction. AbortOnError returns nil without dialing.” The feature was broken in every release the crew could test.
- **Assessment:** The reproduction test “TestCasefileRepro/ContinueOnError” failed 3 of 3 times before any fix; it passed 3 of 3 times with the fix, and the project’s tests and go vet found no new failures. The Skeptic confirmed that the test matched the report. The SonarQube gate passed after one attempt. The scorer could not compare the fixes.
- **Recommendation:** Review by hand; the score could not compare the fixes.

## How often was the crew right?

Rules sealed before the night: answer key fingerprint 786cc7b3779a published 22 December 2026, 04:41 IST; opened after the night; fingerprint matches.

- Total: 18 cases
- Matches the maintainers: 5 of 18 cases (27%)
- Partly matches: 0 of 18 cases (0%)
- Can’t compare: 2 of 18 cases (11%)
- Wrong: 1 of 18 cases (5%)
- Not fixed: 10 of 18 cases (55%)
- Right to decline: 0 of 18 cases (0%)
- Should have declined: 0 of 18 cases (0%)
- Crew errors (included above): 10 of 18 cases (55%)
- Reports with a hint (included above): 0 of 18 cases (0%)

| Case | Result | A: maintainer tests on crew fix | B: crew reproduction on maintainer fix | Crew reproduction on crew fix | Culprit ancestor of fix | Reproduction on culprit’s parent | Hint |
| --- | --- | --- | --- | --- | --- | --- | --- |
| prometheus-2c6e6c-1258 | Not fixed · A crew error stopped work. · upstream pull request 2005 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-6dc720-1268 | Not fixed · A crew error stopped work. · upstream pull request 2212 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| expr-52612b-609 | Can’t compare · A: .: Go build failed: ./float32_test.go:11:6: TestFloat32LiteralComparisons redeclared in this block · upstream pull request 983 · Crew outcome: fixed | cannot compare: .: Go build failed: ./float32_test.go:11:6: TestFloat32LiteralComparisons redeclared in this block | pass | pass | Not checked | Not checked | No |
| prometheus-7d30a8-1619 | Matches the maintainers · upstream pull request 2030 · Crew outcome: fixed | pass | pass | cannot compare: Go build failed: casefile_repro/repro_test.go:17:6: roundTripFunc redeclared in this block | Not checked | Not checked | No |
| prometheus-e03749-2064 | Not fixed · A crew error stopped work. · upstream pull request 2065 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-af24e3-4457 | Wrong · Both cross-checks failed (A and B). · upstream pull request 4638 · Crew outcome: fixed | fail | fail | pass | Not checked | Not checked | No |
| go-github-da8ff8-4484 | Not fixed · A crew error stopped work. · upstream pull request 4486 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| prometheus-552031-2147 | Not fixed · A crew error stopped work. · upstream pull request 2157 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-284029-4656 | Matches the maintainers · upstream pull request 4657 · Crew outcome: fixed | pass | pass | pass | Not checked | Not checked | No |
| prometheus-c9b1ba-2199 | Matches the maintainers · upstream pull request 2200 · Crew outcome: fixed | pass | pass | cannot compare: Go build failed: casefile_repro/repro_test.go:17:6: roundTripFunc redeclared in this block | Not checked | Not checked | No |
| prometheus-7c6a40-2203 | Can’t compare · A: prometheus/graphite: Not all selected Go tests ran to a pass or failure (no match, skip, or setup failure). · upstream pull request 2204 · Crew outcome: fixed | cannot compare: prometheus/graphite: Not all selected Go tests ran to a pass or failure (no match, skip, or setup failure). | pass | pass | Not checked | Not checked | No |
| prometheus-f93020-2213 | Not fixed · A crew error stopped work. · upstream pull request 2214 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-4ef89c-4720 | Matches the maintainers · upstream pull request 4721 · Crew outcome: gate_unavailable | pass | pass | pass | Not checked | Not checked | No |
| prometheus-d45663-2228 | Not fixed · A crew error stopped work. · upstream pull request 2229 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-d5ae3d-4727 | Not fixed · A crew error stopped work. · upstream pull request 4728 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-5c5bbe-4731 | Not fixed · A crew error stopped work. · upstream pull request 4732 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |
| go-github-49f1e2-4762 | Matches the maintainers · upstream pull request 4763 · Crew outcome: gate_unavailable | pass | pass | pass | Not checked | Not checked | No |
| go-github-cb25f1-4807 | Not fixed · A crew error stopped work. · upstream pull request 4808 · Crew outcome: error | Not checked | cannot compare: No usable saved crew reproduction. | Not checked | Not checked | Not checked | No |

The maintainers’ fixes are public. The crew’s test environment had no network access during the night. Some reports suggested a fix themselves (hint: true). A model may have seen older code during its training.

The crew worked for 59 min 54 s.

It waited for 5 h 17 min 15 s.

The computer slept for 7 s.

AI usage in tokens: 5,190,995 input, 44,254 output, 7,250 reasoning.

The records don’t show what happened during 36 s between stops and restarts.
