# Casefile

**Give it last night's bug reports. Wake up to a test that proves each bug, the commit that caused it, and a fix that is ready for your review.**

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=Manas-Sehgxl_casefile&metric=alert_status)](https://sonarcloud.io/summary/overall?id=Manas-Sehgxl_casefile)

Casefile is an overnight crew for Go libraries. [Omega](https://www.npmjs.com/package/@future-agi/omega-core) runs the crew, Tirion writes the tests and the fixes, and SonarQube decides whether a fix may leave draft. If you have the maintainers' own fix, Casefile compares its work with that fix. The report shows the misses beside the hits.

![The morning report: 14 bugs fixed, with the score for each](assets/readme/poster.png)

## Check it in five minutes

| Question | Where to look |
|---|---|
| Does it survive a pulled plug? | Run `npm ci && npm run demo -- --reset --kill-at history`, then `npm run demo -- --fast`. No account, key or model needed. |
| Did it run for 6 hours alone? | [Night 1](runs/2026-12-20-first-night/README.md), 6 h 15 min. [Night 2](runs/2026-12-21-second-night/README.md), 6 h 16 min. [Night 3](runs/2026-12-22-sealed-night/README.md), 6 h 18 min. |
| Was it killed in the middle of a job? | [Night 3](runs/2026-12-22-sealed-night/README.md#the-supervisor-pulled-the-plug-in-the-middle-of-a-case): `SIGKILL` during a case, back in 5 seconds, finished work not repeated |
| What do you read in the morning? | The [night 2](https://manas-sehgxl.github.io/casefile/runs/2026-12-21-second-night/report.html) and [night 3](https://manas-sehgxl.github.io/casefile/runs/2026-12-22-sealed-night/report.html) reports, or night 2 as [Markdown](runs/2026-12-21-second-night/report.md). Each page replays its night in 7 seconds. |
| Did SonarQube change a fix? | [One bug, two attempts](#one-bug-two-attempts) |
| Was the answer key fixed before the results? | [Sealed on GitHub](preregistration/README.md) before night 3, then [published with the score](runs/2026-12-22-sealed-night/README.md) |

## How a case moves

```mermaid
flowchart LR
  R[Bug report] --> A[Reader]
  A --> B[Reproducer<br/>Tirion]
  B --> C[Skeptic]
  C --> D[Bisector<br/>plain code]
  D --> E[Fixer<br/>Tirion]
  E --> F[Local checks]
  F --> G{SonarQube gate}
  G -- fails: exact lines --> E
  G -- passes --> H[PR ready for review]
  A -. too vague .-> X[Declined, with a reason]
  C -. wrong bug .-> B
```

| Role | Job | Why you can trust it |
|---|---|---|
| Reader | Finds the expected and the actual behaviour | May decline a report that is too vague |
| Reproducer (Tirion) | Writes one failing test | The test must fail 3 times out of 3 |
| Skeptic | Compares the test with the report | Sends back a test for a different bug |
| Bisector | Finds the commit that broke it | Plain code, no model. Can answer "it was always broken" |
| Fixer (Tirion) | Fixes the cause | May not change existing tests |
| Gate (SonarQube) | Passes or rejects the pull request | A rejected fix goes back with file and line numbers, 3 attempts at most |
| Reporter | Writes the morning handover | The facts come from the log, not from a model |

Casefile never merges anything. It writes only to the practice copy you configure.

## How well did it do?

Real bug reports from expr, kong, Google's go-github and Prometheus client_golang, each frozen before the maintainers fixed it. "Match" means the maintainers' test passes on our fix **and** our test passes on theirs.

| | Night 1 | Night 2 | Night 3, sealed |
|---|---:|---:|---:|
| Bug reports | 25 | the same 25 | 18 new ones |
| **Fixed, past the SonarQube gate** | **12** | **14** | **6** |
| Fixed, but SonarQube never answered | 0 | 0 | 2 |
| Declined as too vague | 3 | 3 | 0 |
| Rejected by the gate three times | 1 | 0 | 0 |
| Refused by the model provider | 9 | 8 | 10 |
| **Score of the finished fixes** | | | |
| · match the maintainers' fix | 4 | 6 | 5 |
| · fix the reported case, but the maintainers' test asks for more | 4 | 1 | 0 |
| · wrong | 1 | 2 | 1 |
| · the scorer could not compare them | 3 | 5 | 2 |

**A green gate does not prove that a fix is right.** On nights 2 and 3, three fixes passed SonarQube and were still wrong. For this reason the report shows the score beside every fix. It also tells you which fix to check first.

**Night 3 is the fairest test.** Nights 1 and 2 used the same reports, and the crew improved in between. For night 3, a rule selected reports that were new to the crew. We sealed the answer key on GitHub before the start. All five matches came from reports that hint at the fix. [Read what went right and wrong](runs/2026-12-22-sealed-night/README.md).

## Tirion and SonarQube, together

### One bug, two attempts

go-github issue 4775, from the [night 2 log](runs/2026-12-21-second-night/night.log) (times are UTC):

```text
11:03:26  verify  Attempt 1: passed.
11:04:01  gate    Attempt 1: failed. Gate failed: duplicated lines 4.4% (limit 3%), github/github-iterators.go 289-315
11:04:01  fix     Started.
11:10:28  verify  Attempt 2: passed.
11:11:16  gate    Attempt 2: passed.
```

The tests were already green. SonarQube rejected the fix, Tirion got the exact lines back, removed the duplication and passed. On night 1 the same bug failed three times, because the crew only passed on the percentage. [PR #4](https://github.com/Manas-Sehgxl/casefile/pull/4) taught it to pass on the lines.

### The same loop built Casefile

Tirion wrote the crew's source and tests from written briefs. SonarQube checked every pull request, and its findings went back to Tirion. Tirion fixed 47 findings before the merge.

| Pull request | What SonarQube found |
|---|---|
| [#1 The crew](https://github.com/Manas-Sehgxl/casefile/pull/1) | 24 fixed, 18 of them path traversal (S8707) |
| [#2 A full night](https://github.com/Manas-Sehgxl/casefile/pull/2) | 2 fixed, one of them a program looked up through `PATH` (S4036) |
| [#5 Go modules in a subfolder](https://github.com/Manas-Sehgxl/casefile/pull/5) | 2 path traversal findings, found twice before the fix held |
| [#9 Readable report](https://github.com/Manas-Sehgxl/casefile/pull/9) | 1 slow regular expression (S8786) |
| [#10 Sealed answer key](https://github.com/Manas-Sehgxl/casefile/pull/10) | 10 fixed: 6 path traversal, 3 sort order, 1 `PATH` |
| [#13 New report](https://github.com/Manas-Sehgxl/casefile/pull/13) | 5 fixed, two of them keyboard accessibility |
| [#14 Scorer](https://github.com/Manas-Sehgxl/casefile/pull/14) | 1 sort order (S2871) |
| [#27 Report with a replay](https://github.com/Manas-Sehgxl/casefile/pull/27) | 2 fixed: a slow regular expression (S8786), and a keyboard focus problem that showed 47 times in the built pages (S6845). We count it as one. |

We made one mistake. We merged PR #6 while its gate failed (S7039, a loose content security policy). The gate on `main` failed until [PR #7](https://github.com/Manas-Sehgxl/casefile/pull/7) fixed it. After that, we merged nothing without a green gate.

## What Omega does here

- **The case is an Omega workflow.** Omega saves every step in [`case-workflow.ts`](src/case-workflow.ts) before the next step starts. After a crash, `AgentWorkflowRunner.resume` carries on from the saved step.
- **The Reader and the Skeptic are Omega agents.** They reach the model through a [Tirion provider](src/tirion-model.ts) written for Omega.
- **The Reproducer and the Fixer are Omega subagents.** Omega's `SubagentSupervisor` starts Tirion in its own sandboxed folder, with a time limit, and stores the session ([`model-launch.ts`](src/model-launch.ts)).
- **The crew does not repeat a model call that has a saved answer.** It looks for the saved answer before it asks again.

## Pull the plug yourself

You need Linux, Node.js 22.18+, Git, `tar` and `flock`.

```sh
npm ci
npm run demo -- --reset --kill-at history   # kills itself after bisect step 3
npm run demo -- --fast                      # carries on from step 4
```

On a Mac or Windows, or without Node, one container does both steps:

```sh
docker run --rm node:22 bash -c 'git clone -q https://github.com/Manas-Sehgxl/casefile && cd casefile && npm ci --silent && (npm run demo -- --reset --kill-at history; npm run demo -- --fast)'
```

The demo runs the real workflow on a tiny Go library with 40 commits. The agent answers and the gate responses are recordings, and the banner says so. You can also run `npm run demo` and press Ctrl+C whenever you like.

## Would you leave it running?

- **It can say no.** On nights 1 and 2 it declined 3 vague reports instead of guessing.
- **It stops at a draft.** Only a green gate marks a pull request ready, and a person merges it.
- **It tells you what went wrong.** Refusals, failed fixes, crashes and waiting time all have a place in the report.
- **It tells you where to start.** The report puts the riskiest pull request first. After the score, it shows the crew's fix beside the maintainers' fix.
- **It hands over like a hospital ward.** The Markdown report ends every case with a short SBAR note: situation, background, assessment, recommendation. The web page shows the same facts beside the test and the fix.

![Night 3: every check passed, but the fix is wrong. The crew's fix and the maintainers' fix are side by side](assets/readme/first-case.png)

![Night 3, step by step: seven steps, the SIGKILL at 05:07, and the wait for new reports](assets/readme/night.png)

## Known limits

- OpenAI's filter refused 9, 8 and 10 ordinary bug reports on the three nights. Casefile records a refusal and moves on. It does not retry with other words or switch models.
- A handful of Go libraries is a small sample.
- The crew works offline because its instructions say so. Its Go checks have no network at all, but the model process itself does.
- Most of each long night was waiting. The work took between 1 h and 1 h 40 min, and the crew then watched for new reports.

## Run it on your own library

See the [manual](docs/manual.md) for setup, the supervisor, scoring and sealing. To work on Casefile itself: `npm run typecheck` and `npm test`. The tests make no network or model calls.

## Who built it

Built by Manas for the WeMakeDevs Night Shift hackathon, December 2026. Tirion wrote the source and the tests. AI tools used besides Tirion:

- **Claude Code** helped to plan, wrote the briefs for Tirion, reviewed the work, and drafted this README and the film.
- **ElevenLabs** made the voice in the film.
- **Gemini**, through Google's Antigravity, read the bug reports a second time in one experiment. It did not help, and it is not part of Casefile.

MIT licensed. The practice copies keep the licences of their original projects.
