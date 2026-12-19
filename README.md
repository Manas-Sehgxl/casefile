# casefile

Casefile is the start of a TypeScript project for investigating Go library bugs. Today it runs one text-only Omega agent backed by the Tirion CLI. It does not investigate repositories or run overnight jobs yet.

## Run it

Use Node.js 22.18 or newer on a POSIX system. Install `tirion` on your `PATH` and configure a working subscription-backed provider in your Tirion user settings. Casefile uses that sign-in; it does not load `.env` or pass provider API key variables to Tirion.

```sh
npm ci
npm run hello -- "Reply with the word ready"
npm run typecheck
npm test
```

The agent starts Tirion in Ask mode in an empty temporary directory, with Tirion tools disabled. Omega agents that declare tools are not supported. Tests use a fake CLI and make no model calls.
