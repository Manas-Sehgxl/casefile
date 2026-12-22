import { git } from "./history-git.ts";
import type { NightConfig, Target } from "./night-config.ts";
import { github, repoName } from "./publisher-command.ts";
import { asRecord, checkSha, isSonarApp } from "./publish-values.ts";
import { checkSonarProject, hasSonarMainBranchAnalysis } from "./sonar-api.ts";

function githubRemote(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)\/?$/i.exec(value);
  if (!match) return;
  try { return repoName(match[1]!.replace(/\.git$/i, "")); } catch { return; }
}

async function readRepository(target: Target, repo: string, signal?: AbortSignal) {
  try {
    const row = asRecord(await github("GET", `repos/${repo}`, { signal }));
    if (typeof row?.full_name === "string" && repoName(row.full_name) === repo && typeof row.fork === "boolean") return row;
  } catch { signal?.throwIfAborted(); }
  throw new Error(`${target.name}: GitHub repository ${repo} is not reachable or could not be verified.`);
}

function ancestors(row: Record<string, unknown>): string[] {
  return [asRecord(row.parent)?.full_name, asRecord(row.source)?.full_name, githubRemote(row.mirror_url)]
    .flatMap((name) => typeof name === "string" ? [repoName(name)] : []);
}

async function sonarAppVisible(target: Target, repo: string, branch: unknown, signal?: AbortSignal): Promise<boolean | undefined> {
  try {
    if (typeof branch !== "string" || branch.startsWith("-")) return;
    await git(target.repoDir, ["check-ref-format", `refs/heads/${branch}`], signal);
    const ref = branch.split("/").map(encodeURIComponent).join("/");
    const head = asRecord(await github("GET", `repos/${repo}/git/ref/heads/${ref}`, { signal }));
    const sha = asRecord(head?.object)?.sha;
    if (typeof sha !== "string") return;
    checkSha(sha);
    const pages = await github("GET", `repos/${repo}/commits/${sha}/check-suites`, { paginate: true, fields: { per_page: "100" }, signal });
    if (!Array.isArray(pages) || !pages.length) return;
    const lists = pages.map((page) => asRecord(page)?.check_suites);
    if (!lists.every(Array.isArray)) return;
    const apps = lists.flat().map((row: unknown) => asRecord(asRecord(row)?.app)?.slug);
    if (apps.some(isSonarApp)) return true;
    if (apps.every((slug) => typeof slug === "string")) return false;
  } catch { signal?.throwIfAborted(); }
}

function fetchRemote(remotes: string, name: "origin" | "upstream"): string | undefined {
  const prefix = `${name}\t`;
  const urls = remotes.split("\n").filter((line) => line.startsWith(prefix) && line.endsWith(" (fetch)"));
  if (urls.length === 1) return githubRemote(urls[0]!.slice(prefix.length, -" (fetch)".length));
}

interface RepositoryProject {
  target: Target;
  repo: string;
  branch: unknown;
  names: string[];
}

async function verifyRepositories(targets: Target[], signal?: AbortSignal): Promise<RepositoryProject[]> {
  const repositories = new Map<string, Record<string, unknown>>();
  const pairs = new Map<string, RepositoryProject>();
  const upstreams = new Set<string>();
  for (const target of targets) {
    const repo = repoName(target.githubRepo);
    const row = repositories.get(repo) ?? await readRepository(target, repo, signal);
    repositories.set(repo, row);
    ancestors(row).forEach((name) => upstreams.add(name));
    const remotes = await git(target.repoDir, ["remote", "-v"], signal);
    const upstream = fetchRemote(remotes, "upstream");
    if (upstream) upstreams.add(upstream);
    const mirror = (typeof row.mirror_url === "string" && row.mirror_url.length > 0)
      || (upstream !== undefined && fetchRemote(remotes, "origin") === repo);
    if (upstreams.has(repo) || (!row.fork && !mirror)) {
      throw new Error(`${target.name}: GitHub repository ${repo} must be a fork or mirror, not the upstream project.`);
    }
    const key = `${repo}:${target.sonarProjectKey}`;
    const pair = pairs.get(key);
    if (pair) pair.names.push(target.name);
    else pairs.set(key, { target, repo, branch: row.default_branch, names: [target.name] });
  }
  for (const { target, repo } of pairs.values()) {
    if (upstreams.has(repo)) throw new Error(`${target.name}: GitHub repository ${repo} is a fork parent or upstream project.`);
  }
  return [...pairs.values()];
}

function sonarSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(15_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function analysedMainBranch(projectKey: string, fetcher: typeof fetch, signal?: AbortSignal): Promise<boolean> {
  try { return await hasSonarMainBranchAnalysis(projectKey, fetcher, sonarSignal(signal)); }
  catch {
    signal?.throwIfAborted();
    return false;
  }
}

export async function preflightNight(config: NightConfig, fetcher: typeof fetch = fetch, signal?: AbortSignal,
  onWarning?: (message: string) => void): Promise<void> {
  for (const { target, repo, branch, names } of await verifyRepositories(config.targets, signal)) {
    const projectKey = target.sonarProjectKey;
    try { await checkSonarProject(projectKey, fetcher, sonarSignal(signal)); }
    catch {
      signal?.throwIfAborted();
      throw new Error(`${target.name}: SonarQube project ${projectKey} is missing or not reachable.`);
    }
    if (!config.publish) continue;
    const visible = await sonarAppVisible(target, repo, branch, signal);
    if (visible === true) continue;
    if (visible === false && await analysedMainBranch(projectKey, fetcher, signal)) continue;
    const labels = names.join(", ");
    const warning = visible === false
      ? `${labels}: SonarQube has not checked the default branch yet. If the first pull request gets no result, give the SonarQube GitHub app access to this repository.`
      : `${labels}: warning: could not verify the SonarQube GitHub app on ${repo}.`;
    console.warn(warning);
    onWarning?.(warning);
  }
}
