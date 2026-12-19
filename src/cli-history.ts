import { mkdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { cleanCheckouts, materializeCheckout } from "./checkout.ts";
import { runGo } from "./go-runner.ts";
import { detectReproModule, modulePath, reproTestName } from "./go-source.ts";
import { findCulprit } from "./history.ts";
import { checkPath, checkSha, git } from "./history-git.ts";
import { classifyVerdict } from "./verdict.ts";

async function headModule(repo: string, head: string, signal: AbortSignal): Promise<string | undefined> {
  const entry = await git(repo, ["ls-tree", head, "--", "go.mod"], signal);
  if (!/^100(?:644|755) blob /.test(entry)) return;
  return modulePath(await git(repo, ["show", `${head}:go.mod`], signal));
}

async function main(signal: AbortSignal): Promise<void> {
  const { values: { repo, head, repro, state } } = parseArgs({ options: {
    repo: { type: "string" }, head: { type: "string" }, repro: { type: "string" }, state: { type: "string" },
  } });
  if (!repo || !head || !repro || !state) {
    throw new Error("Usage: npm run history -- --repo <dir> --head <sha> --repro <file> --state <dir>");
  }
  for (const path of [repo, repro, state]) checkPath(path);
  checkSha(head);
  const source = await readFile(repro, "utf8");
  const testName = reproTestName(source);
  const headPath = await headModule(repo, head, signal);
  const cacheDir = join(resolve(state), "go-cache");
  const checkoutRoot = join(resolve(state), "checkouts");
  await mkdir(cacheDir, { recursive: true, mode: 0o700 });
  await cleanCheckouts(checkoutRoot);
  const result = await findCulprit({
    repoDir: repo, headSha: head, repro: source, journalPath: join(state, "history.jsonl"), signal,
    onEvent: (event) => console.log(`${new Date().toISOString()} ${JSON.stringify(event)}`),
    async run(sha) {
      if (!headPath) return { kind: "untestable", reason: "Head has no usable go.mod" };
      const reproduction = { source, modulePath: detectReproModule(source, headPath) };
      const checkout = await materializeCheckout({ repoDir: repo, sha, checkoutRoot, repro: reproduction, signal });
      try {
        if (!checkout.modulePath) return { kind: "untestable", reason: "Commit has no usable go.mod" };
        const run = await runGo(["test", "-json", "-count=1", "-run", `^${testName}$`, "./casefile_repro"], {
          dir: checkout.dir, cacheDir, timeoutMs: 120_000, signal,
        });
        if (run.exitCode === 125 && !run.timedOut) throw new Error("Podman could not start the Go test container.");
        return classifyVerdict(run, testName);
      } finally {
        await rm(checkout.dir, { recursive: true, force: true });
      }
    },
  });
  console.log(JSON.stringify(result));
}

const controller = new AbortController();
const stop = (): void => controller.abort();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
try {
  await main(controller.signal);
} catch (error) {
  console.error(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
} finally {
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
}
