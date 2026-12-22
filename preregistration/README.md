# Third night: sealed before it started

This page and `sealed.json` were pushed before the third night began. They fix the bugs, the answer key and the rules, so none of them can be changed after seeing the results.

## Why a third night

The first two nights used the same 25 reports, and the crew improved between them. That makes the second score look better than it may be. The second night's planned kill also landed while the crew was waiting for work, so it did not show a half-done case being picked up again.

This night uses reports the crew has never seen, and the kill is planned for 25 minutes after the start, while there is still work to do.

## How the bugs were chosen

A rule chose them, not a person:

1. Take go-github, Prometheus client_golang, expr and kong. Keep pull requests merged from 1 July 2026 that GitHub links to an issue they closed.
2. Drop features, documentation, performance and chore work, and every bug from the first two nights.
3. Freeze the library at the commit just before the maintainers' fix.
4. Keep the bug only if the maintainers' own changed tests build and fail there, and pass with their fix.

That leaves 18 bugs. kong had none left. Step 4 removed 10 bug fixes whose tests do not build without the fix, because no other fix could be compared with them: prometheus 2129 and 2231, expr 822, and go-github 4365, 4366, 4643, 4655, 4698, 4737 and 4799.

Case names hold the first six characters of the frozen commit: `go-github-284029-4656` is go-github issue 4656, frozen at `284029`.

## What to expect

- 13 of the 18 reports suggest a fix themselves, or link to one. The answer key marks them, and the score will be shown with and without them.
- All 18 describe a real bug, so this night does not test whether the crew declines vague reports. The first two nights did.
- The model provider refused 9 and 8 of the 25 requests on the earlier nights. Refusals will be counted again here.
- The real fixes are public on GitHub. The local copies the crew works from do not contain them, and its instructions say to work offline.
- 18 bugs is a small sample. It says little about other languages or larger codebases.

## Check it

`revealed-key.json` is now published [beside the score](../runs/2026-12-22-sealed-night/README.md). To check it, copy it and `sealed.json` into one folder. Then:

```sh
npm run verify-seal -- --sealed sealed.json --revealed revealed-key.json
```
