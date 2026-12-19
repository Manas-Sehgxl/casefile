import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message, ModelProvider, ModelRequest, ModelUsage } from "@future-agi/omega-core";
import { runTirion } from "./tirion.ts";
import type { TirionOptions, TirionResult, TirionUsage } from "./tirion.ts";

export interface TirionModelOptions {
  schema?: TirionOptions["outputSchema"];
  timeoutMs?: number;
  run?: (prompt: string, options: TirionOptions) => Promise<TirionResult>;
}

function textOf(message: Message): string {
  if (message.role === "tool" || message.toolCalls?.length) {
    throw new Error("The Tirion model is text-only and does not support tool history.");
  }
  if (typeof message.content === "string") return message.content;
  return message.content.map((part) => {
    if (part.type !== "text") throw new Error("The Tirion model only supports text message parts.");
    return part.text;
  }).join("\n");
}

function toPrompt(request: ModelRequest): string {
  if (request.tools.length || request.agent.tools?.length || request.agent.toolAccess === "all") {
    throw new Error("The Tirion model does not support agents with tools.");
  }
  const messages = request.messages.map((message) => ({ role: message.role, content: textOf(message) }));
  return `Continue this conversation as the assistant. Follow the system instructions and answer the user with plain text.\n${JSON.stringify(messages)}`;
}

function toOmegaUsage({ inputTokens, outputTokens, reasoningTokens }: TirionUsage): ModelUsage {
  return {
    inputTokens,
    outputTokens: outputTokens === undefined ? undefined : outputTokens - (reasoningTokens ?? 0),
    reasoningTokens,
    totalTokens: inputTokens === undefined || outputTokens === undefined ? undefined : inputTokens + outputTokens,
  };
}

export function createTirionModel(options: TirionModelOptions = {}): ModelProvider {
  return {
    id: "tirion",
    supports: ["text"],
    // Omega only distinguishes paid from free. The caller pays for the subscription.
    billing: "paid",
    billingSource: "caller",
    async generate(request) {
      const prompt = toPrompt(request);
      const cwd = await mkdtemp(join(tmpdir(), "casefile-tirion-"));
      try {
        const { finalText, usage } = await (options.run ?? runTirion)(prompt, {
          cwd, mode: "ask", timeoutMs: options.timeoutMs ?? 120_000, signal: request.signal, outputSchema: options.schema,
        });
        return { content: finalText, ...(usage && { usage: toOmegaUsage(usage) }) };
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  };
}
