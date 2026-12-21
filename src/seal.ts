import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { writeJson } from "./durable.ts";
import { loadNightConfig } from "./night-config.ts";
import { pathWithin } from "./night-paths.ts";
import { resolveProgram } from "./programs.ts";
import { asRecord } from "./publish-values.ts";
import { isSha } from "./report-cases.ts";
import { readAnswers, resolveAnswersFile } from "./score-answers.ts";
import { canonicalKey, keyCommitment, privateKeyPath, readSealJson, sealBacklog } from "./seal-data.ts";
import type { RevealedKey, Seal, SealedCase } from "./seal-data.ts";

function casefileCommit(): string | undefined {
  try {
    const sha = execFileSync(resolveProgram("git"), ["rev-parse", "--verify", "HEAD"], {
      cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
    }).trim();
    if (isSha(sha)) return sha;
  } catch { /* The source can run outside a Git checkout. */ }
}

function selectKey(value: unknown, backlog: SealedCase[]): RevealedKey["key"] {
  if (!Array.isArray(value)) throw new Error("Expected an array of score answers.");
  const ids = new Set(backlog.map((row) => row.case));
  const key = canonicalKey(value.filter((row: unknown) => {
    const id = asRecord(row)?.case;
    return typeof id === "string" && ids.has(id);
  }));
  const answers = readAnswers(key);
  const missing = [...ids].filter((id) => !answers.has(id));
  if (missing.length) throw new Error(`Missing answer-key entries: ${missing.join(", ")}.`);
  for (const [id, answer] of answers) {
    if (answer instanceof Error) throw new Error(`Invalid answer-key entry for ${id}: ${answer.message}`);
  }
  return key;
}

function sealOutputPath(name: string): string {
  if (name === "." || name === ".." || /^[A-Za-z0-9._-]+$/.exec(name)?.[0] !== name) {
    throw new Error("Expected --out to be a plain directory name in the current working directory.");
  }
  return join(realpathSync.native(process.cwd()), name);
}

export function sealNight(configFile: string, out: string, answersInput: string): { sealedFile: string; privateFile: string } {
  const outDir = sealOutputPath(out);
  const config = loadNightConfig(configFile);
  const answersFile = resolveAnswersFile(answersInput, pathWithin(config.stateDir, "go-cache"));
  const backlog = sealBacklog(config);
  const key = selectKey(readSealJson(answersFile, "answer key"), backlog);
  const revealed: RevealedKey = { key, nonce: randomBytes(32).toString("hex") };
  const commitment = keyCommitment(revealed);
  const privateFile = privateKeyPath(answersFile, commitment);
  const fromOut = relative(outDir, answersFile);
  if (!isAbsolute(fromOut) && !fromOut.startsWith(`..${sep}`)) throw new Error("Keep the answer key outside --out.");
  // Only one level is needed; do not follow an existing --out symlink.
  try { mkdirSync(outDir, { mode: 0o700 }); }
  catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  if (!lstatSync(outDir).isDirectory()) throw new Error("Expected --out to be a directory, not a file or symbolic link.");
  const sealedFile = pathWithin(outDir, "sealed.json");
  const seal: Seal = { version: 1, sealedAt: new Date().toISOString(), backlog, casefileCommit: casefileCommit(), commitment };
  // Do not make the public file visible until its private opening is durable.
  writeJson(privateFile, revealed);
  writeJson(sealedFile, seal);
  return { sealedFile, privateFile };
}

function main(): void {
  const { values } = parseArgs({ options: { config: { type: "string" }, out: { type: "string" } } });
  if (!values.config || values.out === undefined) throw new Error("Usage: npm run seal -- --config FILE --out DIR_NAME (in the current working directory)");
  const answers = process.env.CASEFILE_ANSWERS;
  if (answers === undefined) throw new Error("Set CASEFILE_ANSWERS before sealing the night.");
  const { sealedFile, privateFile } = sealNight(values.config, values.out, answers);
  console.log(`Public seal: ${sealedFile}\nPrivate key and nonce: ${privateFile}`);
  console.log("Commit and push sealed.json to GitHub before starting the night. The public commit time is the evidence that the rules came first; keep the private file unpublished until after the night.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Could not seal the night."); process.exitCode = 1; }
}
