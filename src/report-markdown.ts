const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const autolinks = [
  /(?<!\w)(?:https?:\/\/|www\.)[a-z0-9][^\s`<>\[\]()|&\\]*/,
  /(?<![\w.+-])[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z0-9]+/,
  /(?<![\w@])@[a-z0-9][\w-]*(?:\/[a-z0-9][\w-]*)?/,
  /\b(?:[a-z_][\w]*\.)+[a-z_][\w]*\*\(\)/,
].map((pattern) => pattern.source).join("|");
const punctuation = /&(?=(?:[a-z][a-z\d]*|#[a-z\d]+);)|[<>\[\]`|\\]|\*+|_+|~+/;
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

function escapeInlineText(line: string, cell: boolean, from: number, to = line.length): string {
  return line.slice(from, to).replace(inlineSyntax, (match: string, literal: string | undefined, index: number) => {
    const start = from + index;
    // Code spans also keep bare URLs, addresses, and mentions from becoming links.
    if (literal) return `\`${literal}\``;
    if (match === "|") return cell ? "\\|" : match;
    if (Object.hasOwn(entities, match)) return entities[match]!;
    if (/^[*_~]/u.test(match)) return escapeDelimiter(match, line.charAt(start - 1), line.charAt(start + match.length));
    return `\\${match}`;
  });
}

function inline(line: string, cell: boolean): string {
  const ticks = [...line.matchAll(/`+/gu)];
  const nextByLength = new Map<number, number>();
  const partners: (number | undefined)[] = [];
  for (let i = ticks.length - 1; i >= 0; i--) {
    const width = ticks[i]![0].length;
    partners[i] = nextByLength.get(width);
    nextByLength.set(width, i);
  }
  const pieces: string[] = [];
  let offset = 0;
  let index = 0;
  while (index < ticks.length) {
    const i = index++;
    const next = partners[i];
    if (next === undefined) continue;
    const start = ticks[i]!.index;
    const end = ticks[next]!.index + ticks[next]![0].length;
    const span = line.slice(start, end);
    // Table parsers split pipes before they recognize inline code.
    if (cell && span.includes("|")) break;
    pieces.push(escapeInlineText(line, cell, offset, start), span);
    offset = end;
    index = next + 1;
  }
  pieces.push(escapeInlineText(line, cell, offset));
  const nonempty = pieces.filter(Boolean);
  // Separate neighboring spans so their delimiters do not merge into one run.
  return nonempty.map((piece, index) => nonempty[index - 1]?.endsWith("`") && piece.startsWith("`") ? `&#8203;${piece}` : piece).join("");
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
  if (context === "cell") return lines.map((line) => inline(line, true)).join(" ").trim();
  if (context === "heading") return lines.map((line) => inline(line, false)).join(" ").replace(/(^|\s)(#+)(?=\s*$)/u, "$1\\$2");
  return lines.map(block).join("\n");
}
