import { runAgent } from "@future-agi/omega-core";
import { createTirionModel } from "./tirion-model.ts";

async function main(): Promise<void> {
  const question = process.argv.slice(2).join(" ").trim();
  if (!question) throw new Error('Usage: npm run hello -- "question"');

  const provider = createTirionModel();
  const result = await runAgent(
    { name: "Casefile hello", model: provider.id, instructions: "Answer the user's question directly." },
    question,
    { providers: [provider] },
  );
  if (typeof result.content !== "string") throw new Error("Expected a text answer from Tirion.");
  console.log(result.content);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
