import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { durableWrite, writeJson } from "../src/durable.ts";
import { checkPath, checkSha } from "../src/history-git.ts";
import { resolveProgram } from "../src/programs.ts";

export const demoRepo = "casefile/demo";
const moduleDir = "go";
export const firstFixMarker = "First recorded fix.";
export const reports = [
  { title: "Double is off by one", body: "Double(4) returns 9; it should return 8.", expr: "Double(4)", want: 8 },
  { title: "FloorZero returns one for negatives", body: "FloorZero(-4) returns 1; it should return 0.", expr: "FloorZero(-4)", want: 0 },
  { title: "Something looks odd", body: "I saw something unexpected but don't remember the input." },
] as const;

function fixtureGit(cwd: string, executable: string, args: string[], input?: string): string {
  return execFileSync(executable, ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env: {
      PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_ALLOW_PROTOCOL: "file",
    },
  }).trim();
}

function data(text: string): string {
  return `data ${Buffer.byteLength(text)}\n${text}\n`;
}

function historyStream(): string {
  const releases = [1, 3, 5, 8, 12, 39];
  const files = ["go.mod", "arithmetic.go", "limits.go", "sequence.go", "library_test.go"];
  const change = (file: string, text: string) => `M 100644 inline ${file}\n${data(text)}`;
  const initial = files.map((file) => change(`${moduleDir}/${file}`, readFileSync(new URL(`./library/${file}`, import.meta.url), "utf8"))).join("");
  const commits = [];
  for (let n = 1; n <= 40; n++) {
    const date = Date.UTC(2025, 0, n, 12) / 1_000;
    const message = n === 26 ? "Adjust the doubling formula\n" : `Library revision ${n}\n`;
    const source = n === 26 ? change(`${moduleDir}/arithmetic.go`, "package demo\n\nfunc Double(n int) int { return n*2 + 1 }\n") : "";
    const release = releases.indexOf(n);
    commits.push(`commit refs/heads/main\nmark :${n}\ncommitter Casefile Demo <demo@example.invalid> ${date} +0000\n`,
      data(message), n === 1 ? initial : `from :${n - 1}\n`, source, change("revision.txt", `Sample library revision ${n}\n`), "\n",
      release < 0 ? "" : `reset refs/tags/v1.${release}.0\nfrom :${n}\n\n`);
  }
  return commits.join("");
}

function buildHistory(repo: string, git: string): string {
  const run = (args: string[], input?: string) => fixtureGit(repo, git, args, input);
  run(["init", "-qb", "main", "--object-format=sha1", "--template="]);
  run(["fast-import", "--quiet"], historyStream());
  run(["read-tree", "-m", "-u", "HEAD"]);
  const head = run(["rev-parse", "HEAD"]);
  checkSha(head);
  return head;
}

function launcher(root: string, name: string, entry: string): string {
  const path = join(root, `${name}.mjs`);
  if (/\s/u.test(process.execPath)) throw new Error("The demo needs a Node executable path without spaces.");
  durableWrite(path, `#!${process.execPath}\nimport ${JSON.stringify(new URL(entry, import.meta.url).href)};\n`);
  chmodSync(path, 0o700);
  return path;
}

export function setupDemo(root: string): void {
  checkPath(root);
  mkdirSync(root, { mode: 0o700 });
  const repoDir = mkdtempSync(join(root, "library-"));
  const reportsDir = join(root, "reports");
  mkdirSync(reportsDir, { mode: 0o700 });
  const git = resolveProgram("git");
  const headSha = buildHistory(repoDir, git);
  fixtureGit(root, git, ["clone", "-q", "--bare", "--template=", "--", repoDir, "remote.git"]);
  for (const [i, { title, body }] of reports.entries()) {
    writeJson(join(reportsDir, `${i + 1}.json`), { number: i + 1, title, body, createdAt: `2025-03-0${i + 1}T12:00:00Z` });
  }
  const tirion = launcher(root, "agent", "./recorded-agent.ts");
  const podman = launcher(root, "go-edge", "./go-edge.ts");
  const gh = launcher(root, "unused-gh", "./unused-edge.ts");
  writeJson(join(root, "config.json"), { stateDir: "night", runsDir: "runs", publish: true, concurrency: 1,
    executables: { git, tirion, podman, gh },
    targets: [{ name: "demo", headSha, repoDir, reportsDir, moduleDir, githubRepo: demoRepo, sonarProjectKey: "casefile-demo" }],
  });
}
