const tokenPattern = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[^\n]|[^"\\\n])*"|`[^`]*`|'(?:\\[^\n]|[^'\\\n])*'|[\p{L}_][\p{L}\p{Nd}_]*|[^\s]/gu;

type Token = { text: string; start: number; end: number };

function tokens(source: string): Token[] {
  return [...source.matchAll(tokenPattern)].flatMap(({ 0: text, index: start }) => {
    if (text.startsWith("//") || text.startsWith("/*")) return [];
    return [{ text, start, end: start + text.length }];
  });
}

function literal(text: string): string | undefined {
  if (text.startsWith("`")) return text.slice(1, -1).replaceAll("\r", "");
  if (!text.startsWith('"')) return;
  return text.slice(1, -1).replace(/\\(x[0-9a-f]{2}|u[0-9a-f]{4}|U[0-9a-f]{8}|[0-7]{3}|["\\])/gi, (escape, value: string) => {
    if (value === '"' || value === "\\") return value;
    const octal = /^[0-7]/.test(value);
    const code = Number.parseInt(octal ? value : value.slice(1), octal ? 8 : 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : escape;
  });
}

function validModulePath(path: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9._~/-]*$/.test(path) && path.split("/").every((part) => part && part !== "." && part !== "..");
}

function checkModulePath(path: string): void {
  if (!validModulePath(path)) throw new Error("Invalid Go module path.");
}

function moduleToken(line: string): string | undefined {
  const prefix = /^[ \t]*module[ \t]+/.exec(line);
  if (!prefix) return;
  const rest = line.slice(prefix[0].length);
  const quoted = /^(?:"(?:\\.|[^"\\])*"|`[^`]*`)/.exec(rest)?.[0];
  const tail = /^[ \t]*(?:\/\/[^\n]*)?\r?$/;
  if (quoted && tail.test(rest.slice(quoted.length))) return quoted;
  const bare = /^\S+/.exec(rest)?.[0];
  if (bare && tail.test(rest.slice(bare.length))) return bare;
}

export function modulePath(goMod: string): string | undefined {
  for (const line of goMod.split("\n")) {
    const token = moduleToken(line);
    if (!token) continue;
    const path = literal(token) ?? token;
    return validModulePath(path) ? path : undefined;
  }
}

function importSpecs(source: string): Token[] {
  const all = tokens(source);
  const specs: Token[] = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i]?.text !== "import") continue;
    const next = all[++i];
    if (!next) break;
    if (next.text === "(") {
      while (++i < all.length && all[i]?.text !== ")") {
        const spec = all[i]!;
        if (literal(spec.text) !== undefined) specs.push(spec);
      }
    } else {
      const spec = literal(next.text) === undefined ? all[++i] : next;
      if (spec && literal(spec.text) !== undefined) specs.push(spec);
    }
  }
  return specs;
}

export function detectReproModule(source: string, headModule: string): string {
  if (headModule !== "github.com/expr-lang/expr" && headModule !== "github.com/antonmedv/expr") return headModule;
  const paths = importSpecs(source).map(({ text }) => literal(text) ?? "");
  const old = "github.com/antonmedv/expr";
  return paths.some((path) => path === old || path.startsWith(`${old}/`)) ? old : "github.com/expr-lang/expr";
}

export function rewriteImports(source: string, from: string, to: string): string {
  checkModulePath(from);
  checkModulePath(to);
  if (from === to) return source;
  const parts: string[] = [];
  let cursor = 0;
  for (const spec of importSpecs(source)) {
    const path = literal(spec.text)!;
    if (path !== from && !path.startsWith(`${from}/`)) continue;
    parts.push(source.slice(cursor, spec.start), JSON.stringify(to + path.slice(from.length)));
    cursor = spec.end;
  }
  return parts.join("") + source.slice(cursor);
}

export function goImports(source: string): string[] {
  return importSpecs(source).map(({ text }) => literal(text)!);
}

export function goPackageName(source: string): string | undefined {
  const [keyword, name] = tokens(source);
  if (keyword?.text === "package" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name?.text ?? "")) return name!.text;
}

function reproTestToken(all: Token[]): Token {
  const names = all.flatMap(({ text }, i) => {
    const name = all[i + 1]?.text;
    return text === "func" && name && /^Test(?:[^\p{Ll}][\p{L}\p{Nd}_]*)?$/u.test(name) && all[i + 2]?.text === "("
      ? [all[i + 1]!] : [];
  });
  if (names.length !== 1 || !names[0]) throw new Error("Expected exactly one named Go reproduction test.");
  return names[0];
}

export function reproTestName(source: string): string { return reproTestToken(tokens(source)).text; }

function bodyStart(all: Token[], start: number): number {
  let depth = 0;
  for (let i = start; i < all.length; i++) {
    const { text } = all[i]!;
    if (text === "{" && depth === 0) return i;
    if (text === "(" || text === "[") depth++;
    if (text === ")" || text === "]") depth--;
    if (depth === 0 && (text === ";" || text === "func")) break;
  }
  return all.length;
}

function bodyEnd(all: Token[], start: number): number {
  let depth = 0;
  for (let i = start; i < all.length; i++) {
    if (all[i]!.text === "{") depth++;
    if (all[i]!.text === "}" && --depth === 0) return i;
  }
  return all.length;
}

export function goTestFunctions(source: string): Map<string, string> {
  const all = tokens(source);
  const tests = new Map<string, string>();
  let depth = 0;
  let i = 0;
  while (i < all.length) {
    const first = all[i++]!;
    if (first.text === "{") depth++;
    if (first.text === "}") depth--;
    const name = all[i]?.text;
    if (depth !== 0 || first.text !== "func" || !name || !/^Test(?:[^\p{Ll}][\p{L}\p{Nd}_]*)?$/u.test(name) || all[i + 1]?.text !== "(") continue;
    const end = bodyEnd(all, bodyStart(all, i + 1));
    if (end < all.length) tests.set(name, source.slice(first.start, all[end]!.end));
    i = end + 1;
  }
  return tests;
}

export function renameRepro(source: string, packageName: string, testName: string): string {
  const all = tokens(source);
  const pkg = all[1];
  const test = reproTestToken(all);
  if (all[0]?.text !== "package" || !pkg || pkg.end >= test.start) throw new Error("Expected a Go package declaration.");
  return source.slice(0, pkg.start) + packageName + source.slice(pkg.end, test.start) + testName + source.slice(test.end);
}
