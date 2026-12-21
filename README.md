# casefile

Casefile investigates ordinary Go library bugs in frozen local copies. It tries to write a failing test, find the commit that introduced the bug, and verify a fix. A publishing run can open a draft pull request and mark it ready after the SonarQube Cloud gate passes. Some reports do not yield a reproduction, a single culprit, or a verified fix.

Built with Tirion. Claude Code helped to plan, direct and review the work.

## Pull the plug yourself

On Linux with Node.js 22.18+, Git, `tar`, and `flock`, run `npm ci` once and then:

```sh
npm run demo
```

No account, model, key, or container is needed. The real night workflow works through three reports against a tiny Go library with 40 commits and six tags. It uses recorded agent answers and gate responses, and a local bare Git remote with a local pull-request registry. If Go is installed, it runs the library's checks locally with downloads disabled; otherwise, it uses recorded results. The startup banner tells you which edges are in use.

The pauses give you about 90 seconds to stop it. Press Ctrl+C, close the terminal, or kill the Node process and run `npm run demo` again. Completed work stays in `demo/.state`; work interrupted before its result was saved can run again. For a hands-free test:

```sh
npm run demo -- --reset --kill-at history
npm run demo -- --fast
```

The first command kills itself after saving bisect step 3. The second should say it is carrying on from step 4 without repeating steps 1–3. `--fast` skips pauses, and `--reset` clears only the demo. The final check lists durable step counts, the two local pull requests, and the report path. A failed check exits with status 1.

## The crew

| Agent | Job | Time limit per call |
| --- | --- | --- |
| Reader | Finds the expected and actual behavior in a report. | `askMs`, 3 minutes by default |
| Reproducer | Writes a test that fails for the reported behavior. | `workMs`, 15 minutes by default |
| Skeptic | Checks that the test matches the report. | `askMs` |
| Fixer | Tries to fix the cause without weakening existing tests. | `workMs` |

Casefile runs the tests and checks history itself. It tests the reproduction three times at the frozen head. It checks a candidate with the reproduction, then compares `go vet` findings and test failures against the baseline. Existing findings don’t reject a fix; an additional occurrence does.

## Prepare a night

1. Use Node.js 22.18 or newer on a POSIX system. Install Git, the GitHub CLI (`gh`), `tar`, Podman, and Tirion. Sign in to GitHub with `gh` and to a working model provider in Tirion. Casefile does not load `.env`.
2. Run `npm ci` once. Load `docker.io/library/golang:1.26` into Podman before running Casefile. Casefile does not pull the image for you.
3. Copy `casefile.config.example.json` to `casefile.config.json`. Set each target's local repository path, full head commit SHA, and report directory. `--config` accepts only a plain file name in the current working directory: letters, digits, dots, underscores, and hyphens, ending in `.json` (no directory components). It must resolve to a regular `.json` file inside that directory. Relative paths use the real current working directory, not the location of a symlink’s target; `stateDir` and `runsDir` must be subdirectories of the working directory after resolving symlinks, while each target’s repository and report directory must already exist but may be elsewhere. Keep the repository and its history available for the whole night.
4. Put one JSON file per report in its target's report directory. For example:

   ```json
   { "number": 123, "title": "Option has no effect", "body": "Expected one but got zero after enabling the option.", "createdAt": "2026-01-01T00:00:00Z" }
   ```

5. Prepare the Go module cache and the baseline. This downloads distinct root `go.mod`/`go.sum` pairs from the frozen head, reachable release tags, and first-parent history between the newest 12 releases and the head. The baseline runs offline. Failed historical downloads are reported and retried on the next preparation; successful pairs are reused.

   ```sh
   npm run prepare-night -- --config casefile.config.json
   ```

## Run a night

```sh
npm run night -- --config casefile.config.json
npm run status -- --config casefile.config.json
```

By default the crew uses the model Tirion is set to. You can choose another one for a whole night or for single reports: see [Choose models for a night](design/night-models.md). The crew never changes models after a refusal.

`npm run night` does not install packages. The crew takes the oldest pending report first. Set `minHours` to keep the night open for new report files after the backlog clears. Only time when the night is running counts; computer sleep and time between runs do not count. On Linux, `npm run night` tries to inhibit sleep and idle with `systemd-inhibit` and warns if it cannot, or if the machine starts on battery. If the computer does sleep, waits recheck their deadlines on wake and the morning report lists sleep separately. A dry run (`publish: false`) does not push, open a pull request, or check the gate. A fix that passes local checks in a dry run ends as `fix_unchecked`, not `fixed`.

For a publishing run, set `publish: true` before starting. Set `githubRepo` to your own fork or mirror, not the upstream repository. Sign in with `gh` and give that account permission to push and manage pull requests in the configured repository. Set `sonarProjectKey` to the SonarQube Cloud project that analyzes its pull requests. Set `SONAR_TOKEN` if the project needs it. Before starting a new night, Casefile uses `gh` and SonarQube Cloud to verify each configured GitHub fork or mirror and SonarQube project, even in a dry run. For a plain copy (not a fork), set the local clone’s `origin` to the copy and its `upstream` remote to the original GitHub repository. Casefile uses `upstream` to identify the original; it does not fetch anything from it. A publishing run also checks for a SonarQube app suite on the default branch. A missing or unverified suite is a warning, not a blocker. Podman runs the night's Go checks without network access.

## Logs and restarts

Each night writes `night.log` and `events.jsonl` in a timestamped directory under `runsDir`. The log names the case, step, activity, and outcome. It records model token counts when available. The human log summarizes runs of untestable releases after the first three and logs gate waits once a minute after the initial wait message. The journal keeps individual release results and gate activity transitions for the report’s timing. For example:

```text
00:00:00  sample-123      read       work    Started.
00:00:00  sample-123      finish     work    Outcome: fix_unchecked. Tokens: 12 input, 8 output (0 reasoning).
```

If the process stops, use the same command and config. Keep `stateDir` and `runsDir`. Casefile resumes the active case from its saved checkpoint and reuses saved results. Work that was in flight or whose result was not saved can run again. An infrastructure error gets one retry after the other pending reports. A provider refusal ends that case as `error`, without a retry. The night continues.

Casefile does not merge pull requests. It writes only to the GitHub destination you configure when publishing. Do not configure the upstream repository as that destination. Local runs do not fetch upstream history. Go checks cannot download modules during the night; prepare them ahead of time.

## Leave it running under the supervisor

```sh
npm run supervise -- --config night.json [--crash-test-after 3h]
```

After a crash or failed exit, the supervisor restarts the night from its saved checkpoints. It waits 5 seconds, then 30 seconds, then 2 minutes before each later attempt. It allows at most five restarts in a row. A run longer than 30 minutes resets the count. A clean exit ends supervision.

Add `--crash-test-after 3h` for a pull-the-plug test. The supervisor sends one planned `SIGKILL` to the night’s process group, then restarts the night. Work that was in flight may run again.

The supervisor writes `supervisor.log` in the run folder. The morning report’s “Supervisor and night restarts” section shows planned kills, exits, and restarts alongside the night’s own resume messages.

## Morning report

A finished night writes `report.html`, `report.md`, and `report-message.txt` beside its event journal. Open the HTML locally. It does not load scripts or fonts from the web. The Reporter supplies optional case titles; the saved case and journal supply the facts.

```sh
npm run report -- <night>
npm run report -- <night> --config casefile.config.json
```

Use the timestamped directory name for `<night>`. Keep the event journal and `stateDir/cases`; the rebuild reads them without Git, the model, or network access. Older journals may lack the original bisect range or stop markers. The report identifies missing evidence instead of estimating it from log messages. If no older release was testable, it reports `history_unknown` rather than treating the bug as always broken.

The HTML uses the clock and time zone of the computer that builds it. Commit links use the target’s configured GitHub repository. To preview a six-case night and a twenty-five-case night offline, run `node scripts/render-fixtures.ts` and open the printed file URLs. The Latin-subset fonts and their SIL Open Font License texts are in `assets/fonts/`.

To post the short message, set `CASEFILE_REPORT_WEBHOOK_URL` to a Slack or Discord webhook and add `--send`. Mentions are disabled. The night never posts automatically.

## Score a finished night

After the official night is complete, supply a separate JSON answer file kept outside the repository and Go cache. The crew does not read the answer file.

```sh
CASEFILE_ANSWERS=/path/to/answers.json npm run score -- prepare --config casefile.config.json
CASEFILE_ANSWERS=/path/to/answers.json npm run score -- --night <id>
```

Use `--config NAME` if the night used a different config file name in the current working directory. `CASEFILE_ANSWERS` is the only way to supply an answers file. It must be a regular `.json` file and may be outside the working directory. The answers are a JSON array, for example:

```json
[
  { "case": "expr-841", "answerable": true, "repoDir": "/path/to/a/full/clone", "fixSha": "0123456789abcdef0123456789abcdef01234567", "testFiles": ["builtin/builtin_test.go"], "note": "" },
  { "case": "expr-1017", "answerable": false }
]
```

The scorer counts the distinct cases in the completed night’s event journal. It compares the named test files against the maintainer commit’s first parent and runs the new or changed `Test` functions on a clean copy of the crew’s saved fix, using the maintainer versions of the listed files. It runs the saved crew reproduction separately on the maintainer fix and on the crew fix. The scorer only gives credit for declining when the crew ended with `cannot_tell`. Reports can set `"hint": true` to mark that they themselves suggested a fix.

`score prepare` downloads the modules required by the maintainer fix commits into the night's shared Go cache. Use the same config for preparation and scoring. The score checks run in Podman with networking disabled and that cache mounted read-only. Missing dependencies or incompatible tests can prevent a comparison. If the crew fix already failed the maintainer tests, missing checks are noted rather than changing the decision to `cannot compare`. If the crew named a culprit, the scorer also checks ancestry and runs the reproduction on that commit’s first parent. Leave `CASEFILE_ANSWERS` unset to run just those history checks.

The score is written to `score.json`, `report.html`, and `report.md` in the night directory. Rebuilding the report does not require the answers file. If scoring is interrupted, rerun the same command to pick up saved checks.

## Sealed before the night

1. Before starting, set `CASEFILE_ANSWERS` and run `npm run seal -- --config night.json --out preregistration`. `--out` takes a plain directory name in the real working directory: letters, digits, dots, underscores, and hyphens, but not `.` or `..`. It cannot be a symbolic link. The seal includes only cases in the backlog, and every case must have an answer. Keep the private file printed by the command beside the answers file. It contains the selected answers and a random nonce (a one-time secret).
2. Commit and push **only** `preregistration/sealed.json` to GitHub before starting the night. The commit time in the public GitHub history is the evidence that the rules came first, not the timestamp written by the local clock. Keep the report files unchanged and do not add cases to a sealed night.
3. After the night, copy `preregistration/sealed.json` into the working directory alongside `night.json`. Point `CASEFILE_ANSWERS` at the same answers file and run `npm run score -- --night <id> --config night.json --sealed sealed.json`. The scorer uses the private sealed copy, not the current contents of the answers file. It checks the journal’s case IDs and hashes the report files again before scoring.
4. Publish `revealed-key.json` from the run folder with the score. With both public files in the npm project's working directory, run `npm run verify-seal -- --sealed sealed.json --revealed revealed-key.json`. To verify from another folder holding both files, run the Casefile `src/verify-seal.ts` entry point by its absolute path using `node` and pass the same flags. Verification does not need the original answers file. Use answers and notes you are comfortable publishing; the reveal includes the selected entries, including their local repository paths.

For both scoring and verification, `--sealed` and `--revealed` accept only plain `.json` file names in the real working directory, using the same characters as `--out`. They must be regular files, not symbolic links.

A handful of bugs makes this a small trial. Sealing shows the scoring key was fixed in advance when the public history supports that timing; it does not make the results representative of other bugs.

## Develop

```sh
npm run typecheck
npm test
```

Tests use temporary directories and fake executables. They make no network or model calls.
