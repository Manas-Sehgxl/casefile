export function isSonarApp(value: unknown): boolean { return value === "sonarqubecloud" || value === "sonarcloud"; }

export function checkSha(sha: string): void {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) throw new Error("Expected a full lowercase commit SHA.");
}

export function checkPrNumber(number: number): void {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("Invalid pull request number.");
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

export function oneLine(text: string, limit = 300): string {
  return text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, limit);
}

export function neutraliseGitHub(text: string): string {
  return text
    .replace(/&(?=#|commat\b|num\b)/gi, "＆")
    .replace(/@/g, "＠")
    .replace(/#(?=\d)/g, "＃")
    .replace(/\b(close[sd]?|fix(?:es|ed)?|resolve[sd]?)\b(?=[\s:*_`[\]]+(?:＃|[\w.-]+\/[\w.-]+＃|https?:\/\/))/gi,
      (keyword) => `${keyword[0]}\u200B${keyword.slice(1)}`);
}
