import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { keyCommitment, readRevealedKey, readSeal } from "./seal-data.ts";

export function verifySeal(sealedFile: string, revealedFile: string): boolean {
  return readSeal(sealedFile).commitment === keyCommitment(readRevealedKey(revealedFile));
}

function main(): void {
  const { values } = parseArgs({ options: { sealed: { type: "string" }, revealed: { type: "string" } } });
  if (!values.sealed || !values.revealed) throw new Error("Usage: npm run verify-seal -- --sealed FILE --revealed FILE");
  if (verifySeal(values.sealed, values.revealed)) console.log("Seal verified: fingerprint matches.");
  else { console.error("Seal not verified: fingerprint does not match."); process.exitCode = 1; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch { console.error("Seal not verified: expected readable --sealed and --revealed JSON files with valid seal data."); process.exitCode = 1; }
}
