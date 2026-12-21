import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { keyCommitment, readRevealedKey, readSeal, resolveSealJsonName } from "./seal-data.ts";

export function verifySeal(sealedFile: string, revealedFile: string): boolean {
  return readSeal(sealedFile).commitment === keyCommitment(readRevealedKey(revealedFile));
}

function main(): void {
  const { values } = parseArgs({ options: { sealed: { type: "string" }, revealed: { type: "string" } } });
  if (values.sealed === undefined || values.revealed === undefined) throw new Error("Missing --sealed or --revealed.");
  const sealed = resolveSealJsonName(values.sealed, "--sealed");
  const revealed = resolveSealJsonName(values.revealed, "--revealed");
  if (verifySeal(sealed, revealed)) console.log("Seal verified: fingerprint matches.");
  else { console.error("Seal not verified: fingerprint does not match."); process.exitCode = 1; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch {
    console.error("Seal not verified: run from the folder that holds sealed.json and revealed-key.json, and pass their plain .json file names to --sealed and --revealed.");
    process.exitCode = 1;
  }
}
