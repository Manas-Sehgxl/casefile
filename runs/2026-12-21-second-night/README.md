# Second full night: 21 December 2026

The same 25 bug reports as the first night, run under `npm run supervise` with a planned pull-the-plug test. The run had no input after it started. The laptop was in use for other work, including building Casefile itself.

- **Started:** 15:10 IST. **Ended:** 21:26 IST, after 6 h 16 min. Times in `night.log` are UTC, so 09:40 in the log is 15:10 IST.
- **Pull-the-plug test:** at 18:10 IST the supervisor sent SIGKILL to the whole night. It started the night again 5 seconds later, and the night carried on without repeating a finished step. The backlog was already empty at that moment, so this shows that the night restarts and keeps its finished work, not that it can pick up a half-done case. See `supervisor.log`.
- **Results:** 14 fixed and passed the SonarQube gate, 3 declined for lack of detail, and 8 stopped because the model provider refused the request.
- **SonarQube and Tirion together:** the gate rejected the first go-github-4775 fix for duplicated lines (4.4%, limit 3%, `github/github-iterators.go` lines 289-315). Tirion got those lines back, removed the duplication, and the second attempt passed.
- **Waiting:** the crew finished the backlog after about 1 h 33 min, then waited for new reports until the end.

`score.json` compares the crew's work with the fixes the maintainers made later. The crew never saw those fixes.

- 6 of the 9 fixes that could be compared match: each side's test passes on the other side's fix.
- 1 fixes the reported case but fails the maintainers' test, and 2 are marked wrong.
- 12 of the crew's 14 failing tests also pass on the maintainers' fix. The other 2 could not be compared, because they clash with a helper in the maintainers' test files.

| File | What it is |
|---|---|
| `night.log` | The timeline |
| `events.jsonl` | Every event, one JSON object per line |
| `supervisor.log` | The supervisor's own log, with the planned crash and the restart |
| `report.html`, `report.md` | The morning report, with the score and an SBAR handover for each case |
| `report-message.txt` | The short message for Slack or Discord |
| `score.json` | The score data |

Rescored on 21 December after `score prepare` was run for this night's state folder. The first score had one check that could not build because a Go module was missing from the offline cache; the totals did not change. `score` now refuses to run on an unprepared cache.
