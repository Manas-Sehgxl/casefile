const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const h = (value: string | number): string => String(value).replace(/[&<>"']/g, (char) => entities[char]!);
export const paragraphs = (lines: readonly string[]): string => lines.map((line) => `<p>${h(line)}</p>`).join("");
export const text = (value: string): string => `<bdi>${h(value)}</bdi>`;
export const inlineCode = (value: string): string => h(value).replace(/`([^`]+)`/gu, "<code>$1</code>");

export function link(label: string, url?: string): string {
  const github = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull\/[1-9]\d*|commit\/[a-f0-9]{40}(?:[a-f0-9]{24})?)$/u.test(url ?? "");
  const fragment = /^#[a-z][a-z0-9-]{0,80}$/u.test(url ?? "");
  return url && (github || fragment) ? `<a href="${h(url)}">${label}</a>` : label;
}

export function facts(rows: (readonly [string, string])[], className: string): string {
  return `<dl class="${className}">${rows.map(([label, value]) => `<div><dt>${h(label)}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
}

export type RuleClass = (declarations: string) => string;
