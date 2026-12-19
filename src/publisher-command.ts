import { execFile } from "node:child_process";
import { program as executable } from "./programs.ts";

interface CommandOptions {
  cwd?: string;
  input?: string;
  signal?: AbortSignal;
}

export function command(program: "git" | "gh", args: string[], options: CommandOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(executable(program), args, {
      cwd: options.cwd, signal: options.signal, shell: false, encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024, timeout: 60_000,
      env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" },
    }, (error, stdout, stderr) => {
      if (!error) resolve(stdout);
      else reject(new Error(`${program} ${args[0]} failed: ${stderr.trim().slice(0, 500) || error.code || "unknown error"}`));
    });
    // A command can fail before it reads stdin; prefer the exit diagnostic.
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.input);
  });
}

export function checkBranch(branch: string): void {
  if (!/^casefile\/[A-Za-z0-9][A-Za-z0-9_-]*(?:\/[A-Za-z0-9][A-Za-z0-9_-]*)*$/.test(branch) || branch.length > 200) {
    throw new Error("Expected a branch under casefile/.");
  }
}

export function repoName(repo: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) || /\/\.{1,2}$/.test(repo)) {
    throw new Error("Expected a GitHub repository in owner/name form.");
  }
  return repo.toLowerCase();
}

export async function github(method: "GET" | "POST" | "PATCH", endpoint: string, options: {
  fields?: Record<string, string>;
  data?: Record<string, unknown>;
  paginate?: boolean;
  signal?: AbortSignal;
} = {}): Promise<unknown> {
  const args = ["api", "--hostname", "github.com", "--method", method, endpoint];
  if (options.paginate) args.push("--paginate", "--slurp");
  for (const [name, value] of Object.entries(options.fields ?? {})) args.push("-f", `${name}=${value}`);
  if (options.data) args.push("--input", "-");
  const result = await command("gh", args, { input: options.data && JSON.stringify(options.data), signal: options.signal });
  return JSON.parse(result) as unknown;
}
