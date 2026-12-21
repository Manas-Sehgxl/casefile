const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const autolinks = [
  /(?<!\w)(?:https?:\/\/|www\.)[a-z0-9][^\s`<>\[\]()|&\\]*/,
  /(?<![\w.+-])[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z0-9]+/,
  /(?<![\w@])@[a-z0-9][\w-]*(?:\/[a-z0-9][\w-]*)?/,
].map((pattern) => pattern.source).join("|");
const punctuation = /[&<>\[\]`|\\]|\*+|_+|~+/;
const inlineSyntax = new RegExp(`(${autolinks})|${punctuation.source}`, "giu");
const blockStartPattern = /^(?:#{1,6}|[-+*]|\d{1,9}[.)])(?=\s|$)/u;

function isUnderscoreBreak(line: string): boolean {
  let underscores = 0;
  for (const char of line) {
    if (char === "_") underscores += 1;
    else if (char !== " " && char !== "\t") return false;
  }
  return underscores >= 3;
}

function isSetextUnderline(line: string): boolean {
  let trailing = false;
  for (const char of line) {
    if (char === " " || char === "\t") trailing = true;
    else if (char !== "=" || trailing) return false;
  }
  return true;
}

function isTableDelimiter(line: string): boolean {
  let hasDash = false;
  for (const char of line) {
    if (char === "-") hasDash = true;
    else if (char !== " " && char !== "|" && char !== ":" && char !== "\t") return false;
  }
  return hasDash;
}

function escapesFirstChar(line: string): boolean {
  const first = line[0];
  if (first === "_") return isUnderscoreBreak(line);
  if (first === "=") return isSetextUnderline(line);
  if (first === "|" || first === ":" || first === "-") return isTableDelimiter(line);
  return false;
}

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
  if (blockStartPattern.test(escaped)) {
    return escaped.replace(blockStartPattern, (marker) => `${marker.slice(0, -1)}\\${marker.slice(-1)}`);
  }
  return escapesFirstChar(escaped) ? `\\${escaped}` : escaped;
}

export function escapeMarkdown(value: string, context?: "cell" | "heading"): string {
  const lines = value.split(/\r\n?|\n/u).map((line) => line.trimStart());
  if (context === "cell") return inline(lines.join(" "), true).trim();
  if (context === "heading") return inline(lines.join(" "), false).replace(/(^|\s)(#+)(?=\s*$)/u, "$1\\$2");
  return lines.map(block).join("\n");
}
