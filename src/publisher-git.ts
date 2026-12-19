import { isAbsolute, resolve } from "node:path";
import { checkBranch, command } from "./publisher-command.ts";
import { checkSha } from "./publish-values.ts";

export interface PushFixOptions {
  repoDir: string;
  branch: string;
  baseSha: string;
  expectedHead: string;
}

export function checkLocalPath(path: string): void {
  if (!isAbsolute(path) || resolve(path) !== path || /[\p{Cc}\p{Cf}]/u.test(path)) {
    throw new Error("Expected a canonical absolute local path.");
  }
}

function allowedProtocol(url: string, repositories: ReadonlySet<string>, localRemotes: ReadonlySet<string>): string {
  if (localRemotes.has(url)) return "file";
  const match = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/.exec(url);
  const repo = match?.[1]?.toLowerCase().replace(/\.git$/, "");
  if (repo && repositories.has(repo)) return "https";
  throw new Error("Git origin is not an allowlisted GitHub repository or configured local remote.");
}

function singleUrl(output: string): string {
  const url = output.replace(/\n$/, "");
  if (!url || /[\p{Cc}\p{Cf}]/u.test(url)) throw new Error("Expected exactly one origin URL.");
  return url;
}

function remoteSha(output: string, ref: string): string | undefined {
  if (!output) return undefined;
  const [sha, remoteRef, extra] = output.trimEnd().split("\t");
  if (!sha || remoteRef !== ref || extra !== undefined) throw new Error("Unexpected git ls-remote response.");
  checkSha(sha);
  return sha;
}

export async function pushFix(options: PushFixOptions, repositories: ReadonlySet<string>, localRemotes: ReadonlySet<string>): Promise<void> {
  const { repoDir, branch, baseSha, expectedHead } = options;
  checkLocalPath(repoDir);
  checkBranch(branch);
  checkSha(baseSha);
  checkSha(expectedHead);
  const git = (args: string[]): Promise<string> => command("git", args, { cwd: repoDir });
  const readUrl = singleUrl(await git(["remote", "get-url", "--all", "origin"]));
  const pushUrl = singleUrl(await git(["remote", "get-url", "--push", "--all", "origin"]));
  if (readUrl !== pushUrl) throw new Error("Origin fetch and push URLs must match.");
  const protocol = allowedProtocol(pushUrl, repositories, localRemotes);
  const contact = (args: string[]): Promise<string> => git([
    "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
    "-c", "protocol.allow=never", "-c", `protocol.${protocol}.allow=always`,
    "-c", "http.followRedirects=false", "-c", "remote.origin.mirror=false", ...args,
  ]);
  const ref = `refs/heads/${branch}`;
  const previous = remoteSha(await contact(["ls-remote", "--refs", "origin", ref]), ref);
  if (previous === expectedHead) return;
  for (const sha of [baseSha, expectedHead]) {
    if ((await git(["cat-file", "-t", sha])).trim() !== "commit") throw new Error("Expected a git commit.");
  }
  await git(["merge-base", "--is-ancestor", baseSha, expectedHead]);
  await contact([
    "push", "--no-follow-tags", "--recurse-submodules=no", `--force-with-lease=${ref}:${previous ?? ""}`,
    "origin", `${expectedHead}:${ref}`,
  ]);
}
