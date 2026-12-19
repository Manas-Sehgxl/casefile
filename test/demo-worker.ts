import { runDemo } from "../demo/main.ts";

const [state, option] = process.argv.slice(2);
if (!state) throw new Error("Expected a temporary demo state path.");
if (!await runDemo(state, { fast: true, recordedGo: true, reset: option === "reset", killAt: option === "reset" ? "read" : option })) {
  process.exitCode = 1;
}
