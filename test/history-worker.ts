import { appendFileSync, writeSync } from "node:fs";
import { findCulprit } from "../src/history.ts";
import type { HistoryOptions } from "../src/history.ts";
import type { Verdict } from "../src/verdict.ts";

const { verdicts, log, ...options } = JSON.parse(process.argv[2] ?? "") as
  HistoryOptions & { verdicts: [string, Verdict][]; log: string };
const outcomes = new Map(verdicts);
await findCulprit({ ...options,
  run(sha) {
    appendFileSync(log, `${sha}\n`);
    return outcomes.get(sha)!;
  },
  onEvent(event) {
    if (event.phase !== "bisect") return;
    writeSync(1, "ready\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  },
});
