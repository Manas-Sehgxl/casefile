import { missing } from "./durable.ts";
import { loadNightConfig } from "./night-config.ts";
import { readAnswers, resolveAnswersFile } from "./score-answers.ts";
import type { Answer } from "./score-answers.ts";
import type { VerifiedSeal } from "./score-data.ts";
import { compareSealNames, keyCommitment, privateKeyPath, readRevealedKey, readSeal, sealBacklog } from "./seal-data.ts";
import type { RevealedKey } from "./seal-data.ts";

interface ScoreSealOptions {
  sealedFile: string;
  answersFile?: string;
  configFile?: string;
  cacheDir: string;
  ids: string[];
  firstEventAt: unknown;
}

function loadPrivateKey(answersFile: string, commitment: string): RevealedKey {
  try { return readRevealedKey(privateKeyPath(answersFile, commitment)); }
  catch (error) {
    if (!missing(error)) throw error;
    throw new Error("Private sealed key not found for this commitment next to CASEFILE_ANSWERS.");
  }
}

export function verifyScoreSeal(options: ScoreSealOptions): { sealed: VerifiedSeal; revealed: RevealedKey; answers: Map<string, Answer | Error> } {
  const { sealedFile, answersFile, configFile, cacheDir, ids, firstEventAt } = options;
  if (answersFile === undefined) throw new Error("Set CASEFILE_ANSWERS to locate the private sealed key.");
  const seal = readSeal(sealedFile);
  const revealed = loadPrivateKey(resolveAnswersFile(answersFile, cacheDir), seal.commitment);
  if (keyCommitment(revealed) !== seal.commitment) throw new Error("Private sealed key does not match the public commitment.");

  const cases = JSON.stringify([...ids].sort(compareSealNames));
  const reports = sealBacklog(loadNightConfig(configFile ?? "casefile.config.json"));
  if (JSON.stringify(seal.backlog) !== JSON.stringify(reports) || JSON.stringify(seal.backlog.map((row) => row.case)) !== cases) {
    throw new Error("The night's backlog does not match sealed.json (case ids or report hashes differ).");
  }
  const answers = readAnswers(revealed.key);
  if (JSON.stringify([...answers.keys()].sort(compareSealNames)) !== cases) throw new Error("The sealed answer ids do not match the night's backlog.");
  for (const [id, answer] of answers) {
    if (answer instanceof Error) throw new Error(`Invalid sealed answer for ${id}: ${answer.message}`);
  }
  const { sealedAt, commitment } = seal;
  const beforeFirstEvent = typeof firstEventAt === "string" && Date.parse(sealedAt) < Date.parse(firstEventAt);
  return { sealed: { sealedAt, commitment, verified: true, beforeFirstEvent }, revealed, answers };
}
