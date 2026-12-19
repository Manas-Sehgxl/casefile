import { runDemo } from "../demo/main.ts";

const option = process.argv[2];
if (!await runDemo(process.cwd(), { fast: true, recordedGo: true, reset: option === "reset", killAt: option === "reset" ? "read" : option })) {
  process.exitCode = 1;
}
