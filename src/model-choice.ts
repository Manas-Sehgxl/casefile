import { asRecord } from "./publish-values.ts";

export interface ModelChoice { provider: string; model: string }

function plainName(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9]/.test(value) && value.length <= 80 && !/[^A-Za-z0-9_.-]/.test(value);
}

export function readModelChoice(value: unknown): ModelChoice {
  const row = asRecord(value);
  if (!plainName(row?.provider) || !plainName(row?.model) || Object.keys(row).length !== 2) {
    throw new Error("Expected provider and model to be short plain names (letters, digits, dots, underscores, or hyphens).");
  }
  return { provider: row.provider, model: row.model };
}

export function modelLabel(choice?: ModelChoice): string {
  return choice ? `${choice.provider}/${choice.model}` : "Tirion default";
}

export function refusalMessage(choice?: ModelChoice): string {
  return choice ? `The model provider ${choice.provider} refused the request.` : "The model provider refused the request.";
}
