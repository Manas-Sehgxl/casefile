const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const autolinks = [
  /(?<!\w)(?:https?:\/\/|www\.)[a-z0-9][^\s`<>\[\]()|&\\]*/,
  /(?<![\w.+-])[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z0-9]+/,
  /(?<![\w@])@[a-z0-9][\w-]*(?:\/[a-z0-9][\w-]*)?/,
].map((pattern) => pattern.source).join("|");
const punctuation = /[&<>\[\]`|\\]|\*+|_+|~+/;
const inlineSyntax = new RegExp(`(${autolinks})|${punctuation.source}`, "giu");
const blockStarts = [
  /^(?:#{1,6}|[-+*]|\d{1,9}[.)])(?=\s|$)/u,
  /^(?:_(?=(?:[ \t]*_){2,}[ \t]*$)|=(?==*[ \t]*$))/u,
  /^(?=[ |:\t-]*-[ |:\t-]*$)[|:-]/u,
];

function escapeDelimiter(run: string, before: string, after: string): string {
  if (!/\S/u.test(before + after)) return run;
  const word = /[\p{L}\p{M}\p{N}]/u;
  if (run[0] === "_" && word.test(before) && word.test(after)) return run;
  return [...run].map((char) => `\\${char}`).join("");
}

function inline(line: string, cell: boolean): string {
  return line.replace(inlineSyntax, (match: string, autolink: string | undefined, start: number) => {
    // Code spans keep bare URLs, addresses, and mentions from becoming links.
    if (autolink) return `\`${autolink}\``;
    if (match === "|") return cell ? "\\|" : match;
    if (Object.hasOwn(entities, match)) return entities[match]!;
    if (/^[*_~]/u.test(match)) return escapeDelimiter(match, line.charAt(start - 1), line.charAt(start + match.length));
    return `\\${match}`;
  });
}

function block(line: string): string {
  const escaped = inline(line, false);
  const start = blockStarts.find((pattern) => pattern.test(escaped));
  return start ? escaped.replace(start, (marker) => `${marker.slice(0, -1)}\\${marker.slice(-1)}`) : escaped;
}

export function escapeMarkdown(value: string, context?: "cell" | "heading"): string {
  const lines = value.split(/\r\n?|\n/u).map((line) => line.trimStart());
  if (context === "cell") return inline(lines.join(" "), true).trim();
  if (context === "heading") return inline(lines.join(" "), false).replace(/(^|\s)(#+)(?=\s*$)/u, "$1\\$2");
  return lines.map(block).join("\n");
}
