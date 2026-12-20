import { asRecord } from "./publish-values.ts";

export const placeLimit = 10;

export interface GatePlace {
  path: string;
  position?: string;
  description: string;
}

export interface GatePlaces {
  metric: string;
  places: readonly GatePlace[];
  total: number;
}

export function filePath(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 1000 || /[\\:\p{C}\p{Zl}\p{Zp}]/u.test(value)) return;
  if (value.split("/").every((part) => part && part !== "." && part !== "..")) return value;
}

export function componentPath(key: unknown, project: string): string | undefined {
  const prefix = `${project}:`;
  if (typeof key === "string" && key.startsWith(prefix)) return filePath(key.slice(prefix.length).replace(/^\//, ""));
}

export function count(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
}

export function decimal(value: unknown): number | undefined {
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))) return Number(value);
}

export function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error("Missing SonarCloud response array.");
  return value.map((item) => {
    const row = asRecord(item);
    if (!row) throw new Error("Invalid SonarCloud response row.");
    return row;
  });
}
