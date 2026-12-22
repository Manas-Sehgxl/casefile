# Sealed night: 22 December 2026

18 bug reports the crew had never seen. The bugs, the rules and a fingerprint of the answer key were [pushed to GitHub before the start](../../preregistration/README.md).

- **Started:** 04:42 IST. **Ended:** 11:00 IST, after 6 h 18 min. Times in `night.log` are UTC, so 23:12 in the log is 04:42 IST.
- **Input:** none after the first command. The laptop was in use for other work at the same time: Claude Code rendered the film and directed Tirion on Casefile itself.
- **Work and waiting:** the crew worked for about an hour. The rest was waiting, first for SonarQube and then for new reports.

## The supervisor pulled the plug in the middle of a case

```text
23:36:44  go-github-284029-4656  fix     Model fix-1: 701473 input, 4602 output
23:36:45  go-github-284029-4656  verify  Started.
23:37:14  supervisor                     Sending SIGKILL to the night process group (planned crash test).
23:37:19  supervisor                     Started again (restart 1).
23:37:21  go-github-284029-4656  verify  Picked up go-github-284029-4656 again at verify.
23:37:27  go-github-284029-4656  verify  Attempt 1: passed.
23:38:20  go-github-284029-4656  gate    Attempt 1: passed.
```

The finished fix, a model call of 701,473 input tokens, was not made again. Only the check that was running at that moment started over.

## Results

| | Bugs |
|---|---:|
| Fixed, past the SonarQube gate | 6 |
| Fixed, but SonarQube never answered | 2 |
| Refused by the model provider | 10 |

`score.json` compares the eight fixes with the maintainers' own fixes:

| | Bugs |
|---|---:|
| Match, in both directions | 5 |
| Wrong | 1 |
| The scorer could not compare them | 2 |

- **The wrong one is go-github-4457.** The report does not say which type name GitHub sends. The crew guessed `EnterpriseTeam`, wrote a test for its own guess and passed it. GitHub sends `BusinessTeam`. Every check was green.
- **The two it could not compare, checked by hand:** both fix what the report shows, and both fail the maintainers' test, which asks for more. expr-609 misses `in` with float literals. prometheus-2203 still dials after an error in `ContinueOnError` mode.
- **Hints:** 13 of the 18 reports suggest a fix or link to one, and `revealed-key.json` marks them. The first version of the report showed "No" for all of them, because the crew's copies of the reports did not carry that mark. The report now reads the marks from the opened key.

| | Match | Partly (by hand) | Wrong | Refused |
|---|---:|---:|---:|---:|
| 13 reports with a hint | 5 | 0 | 1 | 7 |
| 5 reports without a hint | 0 | 2 | 0 | 3 |

So this night shows no full match without a hint. The sample is too small to say more.

## What went wrong

- **SonarQube did not answer for two pull requests**, [25](https://github.com/Manas-Sehgxl/go-github-night-shift/pull/25) and [26](https://github.com/Manas-Sehgxl/go-github-night-shift/pull/26). They still had no analysis nine hours later. The crew left both as drafts. Both fixes match the maintainers'. Since [PR #19](https://github.com/Manas-Sehgxl/casefile/pull/19) a waiting night asks again.
- **The provider refused 10 of 18 ordinary bug reports**, more than on the earlier nights. The crew recorded each refusal and moved on.
- **"The computer slept" in the log is wrong.** It did not sleep. The CPU was busy between two clock readings. [PR #21](https://github.com/Manas-Sehgxl/casefile/pull/21) fixes it. We did not change the published log.
- **The Reporter returned no usable titles**, so the report uses the titles of the bug reports.

## Changed after the night

We did not change the log, the crew's fixes or the answer key. We changed three things that read them:

- **The scorer became stricter.** It first called go-github-4457 a partial match. [PR #23](https://github.com/Manas-Sehgxl/casefile/pull/23) makes it "wrong" when both cross-checks fail.
- **The report became clearer** on refusals and on fixes that wait for SonarQube ([PR #22](https://github.com/Manas-Sehgxl/casefile/pull/22)).
- **The report has a new design** ([PR #27](https://github.com/Manas-Sehgxl/casefile/pull/27)). It shows the crew's fix beside the maintainers' fix, and its hint column is now right. The scores are the same.

## Check the seal

From a folder that holds both files:

```sh
cp preregistration/sealed.json runs/2026-12-22-sealed-night/revealed-key.json .
npm run verify-seal -- --sealed sealed.json --revealed revealed-key.json
```

| File | What it is |
|---|---|
| `night.log` | The timeline |
| `events.jsonl` | Every event, one JSON object per line |
| `supervisor.log` | The supervisor's log, with the planned crash and the restart |
| `report.html`, `report.md` | The morning report with the score |
| `report-message.txt` | The short message for Slack or Discord |
| `score.json` | The score data |
| `maintainer-fixes.json` | The maintainers' own fixes, saved after the night for the comparison |
| `revealed-key.json` | The answer key, sealed before the start |
