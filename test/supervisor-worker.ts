import { join } from "node:path";
import { runSupervisor } from "../src/supervise.ts";

const mode = process.argv[2];
const slow = mode === "backoff";
try {
  process.exitCode = await runSupervisor("night.json", {
    nightScript: join(process.cwd(), "fake-night.cjs"),
    restartDelaysMs: slow ? [5_000, 5_000, 5_000] : [5, 10, 15],
    crashAfterMs: mode?.startsWith("planned") ? 1000 : undefined,
    resetAfterMs: mode === "reset" ? 400 : undefined,
  });
} catch (error) { console.error(error); process.exitCode = 1; }
