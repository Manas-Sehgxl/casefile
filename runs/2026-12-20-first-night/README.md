# First full night: 20 December 2026

This is an unedited run of `npm run night` on 25 real bug reports. The reports come from four Go libraries: expr, kong, go-github and Prometheus client_golang. The crew worked in public practice copies, frozen before the maintainers fixed the bugs.

- **Started:** 00:51 IST. **Ended:** 07:07 IST, after 6 h 15 min. The run had no input after it started. The laptop was not idle. Its charger was connected at about 02:15, and other work continued beside the run.
- Times in `night.log` are UTC, so 19:21 in the log is 00:51 IST.
- **Results:** the crew fixed 12 bugs, and those fixes passed the SonarQube gate. It declined 3 reports that had too little detail. The gate rejected 1 fix three times. The model provider refused 9 requests, and those cases stopped.
- **Waiting:** the crew finished the backlog after about 1 h 42 min, then waited for new reports until the end.

`score.json` compares the crew's work with the fixes the maintainers made later. The crew never saw those fixes.

- 4 of the 9 fixes that could be compared match: each side's test passes on the other side's fix.
- 4 fix the reported case but fail the maintainers' test. 1 is wrong.
- 12 of the crew's 13 failing tests also pass on the maintainers' fix.

| File | What it is |
|---|---|
| `night.log` | The timeline |
| `events.jsonl` | Every event, one JSON object per line |
| `report.html`, `report.md` | The morning report, with the score |
| `score.json` | The score data |
| `maintainer-fixes.json` | The maintainers' own fixes, saved after the night for the comparison |
