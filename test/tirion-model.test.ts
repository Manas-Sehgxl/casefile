import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { runAgent, tool } from "@future-agi/omega-core";
import { createTirionModel } from "../src/tirion-model.ts";
import { fakeTirion } from "./fake-tirion.ts";

test("refuses tools when the provider is used by an Omega agent", async (t) => {
  const { bin } = await fakeTirion(t);
  const provider = createTirionModel();
  const lookup = tool({ name: "lookup", description: "Look up a value", inputSchema: {}, execute: () => "found" });
  await assert.rejects(runAgent(
    { name: "With tool", instructions: "Answer directly.", model: provider.id, tools: [lookup] },
    "Hello",
    { providers: [provider] },
  ), /does not support agents with tools/);
  await assert.rejects(access(join(bin, "agent-cwd")), { code: "ENOENT" });
});

test("runs one Omega agent on the fake Tirion and cleans up its workspace", async (t) => {
  const { bin } = await fakeTirion(t);
  const provider = createTirionModel();
  const result = await runAgent(
    { name: "Text only", model: provider.id, instructions: "Answer directly." },
    "Hello from Omega",
    { providers: [provider] },
  );
  assert.equal(result.content, "fake answer: Hello from Omega");
  assert.equal(result.usage?.inputTokens, 12);
  assert.equal(result.usage?.outputTokens, 6);
  assert.equal(result.usage?.reasoningTokens, 2);
  assert.equal(result.usage?.totalTokens, 20);
  const agentCwd = await readFile(join(bin, "agent-cwd"), "utf8");
  await assert.rejects(access(agentCwd), { code: "ENOENT" });
});
