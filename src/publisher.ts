import { checkBranch, command, github, repoName } from "./publisher-command.ts";
import { checkLocalPath, pushFix } from "./publisher-git.ts";
import type { PushFixOptions } from "./publisher-git.ts";
import { asRecord, checkPrNumber, checkSha, isSonarApp, neutraliseGitHub, oneLine } from "./publish-values.ts";
import { isGatePass } from "./sonar.ts";
import type { GateCheck, GatePass } from "./sonar.ts";

export type { PushFixOptions } from "./publisher-git.ts";

export interface PublisherOptions {
  allowedRepos: readonly string[];
  localRemotes?: readonly string[];
}

export interface PrRef {
  readonly repo: string;
  readonly number: number;
}

export interface PullRequest extends PrRef {
  readonly branch: string;
  readonly headSha: string;
  readonly state: "open" | "closed";
  readonly draft: boolean;
}

export interface DraftPrOptions {
  repo: string;
  branch: string;
  title: string;
  body: string;
}

export interface PrUpdate {
  title?: string;
  body?: string;
}

export interface Publisher {
  pushFix(options: PushFixOptions): Promise<void>;
  ensureDraftPr(options: DraftPrOptions): Promise<PullRequest>;
  updatePr(pr: PrRef, update: PrUpdate): Promise<void>;
  markReady(pr: PrRef, headSha: string, gate: GatePass): Promise<void>;
  githubCheck(pr: PrRef, headSha: string, signal?: AbortSignal): Promise<GateCheck | undefined>;
}

function parsePr(value: unknown, repo: string, branch?: string): PullRequest {
  const row = asRecord(value);
  const head = asRecord(row?.head);
  const headRepo = asRecord(head?.repo)?.full_name;
  const baseRepo = asRecord(asRecord(row?.base)?.repo)?.full_name;
  if (typeof baseRepo !== "string" || repoName(baseRepo) !== repo) throw new Error("Unexpected base repository.");
  const ref = head?.ref;
  if (typeof headRepo !== "string" || repoName(headRepo) !== repo || typeof ref !== "string" || (branch && ref !== branch)) {
    throw new Error("Pull request does not use the expected casefile head repository and branch.");
  }
  checkBranch(ref);
  const sha = head?.sha;
  if (!row || typeof row.number !== "number" || typeof sha !== "string" || typeof row.draft !== "boolean") {
    throw new Error("Invalid GitHub pull request response.");
  }
  if (row.state !== "open" && row.state !== "closed") throw new Error("Invalid GitHub pull request state.");
  checkPrNumber(row.number);
  checkSha(sha);
  return { repo, number: row.number, state: row.state, draft: row.draft, headSha: sha, branch: ref };
}

function pages(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Invalid GitHub paginated response.");
  return value;
}

async function findPr(repo: string, branch: string): Promise<PullRequest | undefined> {
  const result = await github("GET", `repos/${repo}/pulls`, {
    paginate: true, fields: { state: "all", head: `${repo.split("/")[0]}:${branch}`, per_page: "100" },
  });
  const prs = pages(result).flatMap(pages).map((row) => parsePr(row, repo, branch));
  return prs.find((pr) => pr.state === "open") ?? prs[0];
}

function titleText(title: string): string {
  const safe = neutraliseGitHub(oneLine(title, 250));
  if (!safe) throw new Error("Expected a non-empty pull request title.");
  return safe;
}

async function createDraft(repo: string, branch: string, title: string, body: string): Promise<PullRequest> {
  const target = asRecord(await github("GET", `repos/${repo}`));
  if (typeof target?.full_name !== "string" || repoName(target.full_name) !== repo) throw new Error("Unexpected GitHub repository.");
  const base = target.default_branch;
  if (typeof base !== "string" || base.startsWith("-")) throw new Error("Invalid repository default branch.");
  await command("git", ["check-ref-format", `refs/heads/${base}`]);
  const data = { head: branch, base, title: titleText(title), body: neutraliseGitHub(body), draft: true };
  try {
    return parsePr(await github("POST", `repos/${repo}/pulls`, { data }), repo, branch);
  } catch (error) {
    const existing = await findPr(repo, branch);
    if (existing) return existing;
    throw error;
  }
}

async function findCheck(repo: string, headSha: string, signal?: AbortSignal): Promise<GateCheck | undefined> {
  checkSha(headSha);
  const result = await github("GET", `repos/${repo}/commits/${headSha}/check-runs`, {
    paginate: true, fields: { check_name: "SonarCloud Code Analysis", filter: "latest", per_page: "100" }, signal,
  });
  const checks = pages(result).flatMap((page) => pages(asRecord(page)?.check_runs)).map(asRecord);
  const matches = checks.filter((check) => check?.name === "SonarCloud Code Analysis"
    && check.head_sha === headSha && isSonarApp(asRecord(check.app)?.slug));
  const check = matches.length === 1 ? matches[0] : undefined;
  if (check?.status !== "completed") return undefined;
  if (check.conclusion === "success") return { headSha, status: "passed" };
  if (check.conclusion === "failure") return { headSha, status: "failed" };
  return undefined;
}

export function createPublisher(options: PublisherOptions): Publisher {
  const repositories = new Set(options.allowedRepos.map(repoName));
  const localRemotes = new Set(options.localRemotes ?? []);
  for (const remote of localRemotes) checkLocalPath(remote);

  function allowedRepo(repo: string): string {
    const name = repoName(repo);
    if (!repositories.has(name)) throw new Error("GitHub repository is not allowlisted.");
    return name;
  }

  function checkedRef(pr: PrRef): PrRef {
    const repo = allowedRepo(pr.repo);
    checkPrNumber(pr.number);
    return { repo, number: pr.number };
  }

  function endpoint(pr: PrRef): string {
    return `repos/${pr.repo}/pulls/${pr.number}`;
  }

  async function readPr(pr: PrRef) {
    const raw = asRecord(await github("GET", endpoint(pr)));
    const current = parsePr(raw, pr.repo);
    if (current.number !== pr.number) throw new Error("Unexpected GitHub pull request number.");
    return { raw, current };
  }

  return {
    pushFix: (input) => pushFix(input, repositories, localRemotes),
    async ensureDraftPr({ repo, branch, title, body }) {
      repo = allowedRepo(repo);
      checkBranch(branch);
      return await findPr(repo, branch) ?? createDraft(repo, branch, title, body);
    },
    async updatePr(pr, { title, body }) {
      pr = checkedRef(pr);
      const { raw, current } = await readPr(pr);
      if (current.state !== "open") throw new Error("Pull request is closed.");
      const data: Record<string, string> = {};
      if (title !== undefined) {
        const safe = titleText(title);
        if (safe !== raw?.title) data.title = safe;
      }
      if (body !== undefined) {
        const safe = neutraliseGitHub(body);
        if (safe !== raw?.body) data.body = safe;
      }
      if (Object.keys(data).length) await github("PATCH", endpoint(pr), { data });
    },
    async markReady(pr, headSha, gate) {
      pr = checkedRef(pr);
      checkSha(headSha);
      if (!isGatePass(gate, headSha) || gate.pullRequest !== pr.number) throw new Error("Expected a passed gate for this pull request and commit.");
      const { current } = await readPr(pr);
      if (current.state !== "open" || current.headSha !== headSha) throw new Error("Pull request is closed or its head has changed.");
      // GitHub's ready mutation has no atomic expected-head argument.
      if (current.draft) await command("gh", ["pr", "ready", String(pr.number), "--repo", `github.com/${pr.repo}`]);
    },
    githubCheck(pr, headSha, signal) {
      return findCheck(checkedRef(pr).repo, headSha, signal);
    },
  };
}
