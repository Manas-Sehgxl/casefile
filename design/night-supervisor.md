# Run a night under a supervisor

```sh
npm run supervise -- --config casefile.config.json
```

The supervisor holds the sleep inhibitor between runs as well as during them. It restarts a night that exits unsuccessfully, using the same config and saved checkpoints. The pauses are 5 seconds, 30 seconds, then 2 minutes for subsequent attempts. It stops after five consecutive restarts; a night child that runs longer than 30 minutes resets that limit. A clean exit ends supervision. Ctrl+C or SIGTERM to the supervisor forwards the signal to the night without restarting it. Only one supervisor can use a state directory at a time.

To test recovery without staying at the keyboard:

```sh
npm run supervise -- --config casefile.config.json --crash-test-after 3h
```

Use whole hours (`3h`) or minutes (`90m`). The supervisor announces the test, then sends SIGKILL once to the night’s process group. If the deadline falls during a restart pause, it kills the next child instead. Saved work remains; in-flight work may run again. Look for `supervisor.log` in the night’s run directory and the restart section in the morning report. The night’s own log remains separate.
