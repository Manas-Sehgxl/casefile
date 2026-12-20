import { moduleFile } from "../src/module-dir.ts";
import { pathWithin } from "../src/night-paths.ts";
import { crewGit } from "../src/crew-checkout.ts";
import { readJson, writeJson } from "../src/durable.ts";
import { checkBranch } from "../src/publisher-command.ts";
import { createPublisher } from "../src/publisher.ts";
import type { PrRef, Publisher, PullRequest } from "../src/publisher.ts";
import { checkPrNumber, checkSha } from "../src/publish-values.ts";
import { isGatePass } from "../src/sonar.ts";
import { demoRepo, firstFixMarker } from "./fixture.ts";

interface Draft extends PullRequest { title: string; body: string }

export function localRemote(root: string, moduleDir?: string) {
  const remote = pathWithin(root, "remote.git");
  const path = pathWithin(root, "pulls.json");
  const saved = () => readJson<Draft[]>(path) ?? [];
  const git = (args: string[]) => crewGit(remote, args);
  const local = createPublisher({ allowedRepos: [], localRemotes: [remote] });
  function allowed(repo: string): void {
    if (repo !== demoRepo) throw new Error("Expected the demo repository.");
  }
  function find(pr: PrRef): Draft {
    allowed(pr.repo);
    checkPrNumber(pr.number);
    const row = saved().find(({ number }) => number === pr.number);
    if (!row) throw new Error("No such local pull request.");
    return row;
  }
  async function head(branch: string): Promise<string> {
    checkBranch(branch);
    const sha = (await git(["rev-parse", "--verify", `refs/heads/${branch}`])).trim();
    checkSha(sha);
    return sha;
  }
  function update(row: Draft): void {
    writeJson(path, saved().map((pr) => pr.number === row.number ? row : pr));
  }
  const publisher: Publisher = {
    async pushFix(opts) {
      checkBranch(opts.branch);
      await crewGit(opts.repoDir, ["remote", "set-url", "origin", remote]);
      await local.pushFix(opts);
    },
    async ensureDraftPr({ repo, branch, title, body }) {
      allowed(repo);
      const headSha = await head(branch);
      const rows = saved();
      const prior = rows.find((pr) => pr.branch === branch);
      if (prior) return { ...prior, headSha };
      const row: Draft = { repo, branch, number: rows.length + 1, state: "open", draft: true, headSha, title, body };
      writeJson(path, [...rows, row]);
      return row;
    },
    async updatePr(pr, change) {
      const prior = find(pr);
      update({ ...prior, ...change, headSha: await head(prior.branch) });
    },
    async markReady(pr, sha, gate) {
      const prior = find(pr);
      if (!isGatePass(gate, sha) || gate.pullRequest !== pr.number || await head(prior.branch) !== sha) {
        throw new Error("Local pull request has no passing gate for its head.");
      }
      if (prior.draft) update({ ...prior, draft: false, headSha: sha });
    },
    async githubCheck() { return undefined; },
  };

  const fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.origin !== "https://sonarcloud.io") throw new Error("Unexpected recorded gate origin.");
    if (url.pathname === "/api/components/show" && url.searchParams.get("component") === "casefile-demo") {
      return Response.json({ component: { key: "casefile-demo" } });
    }
    if (url.pathname === "/api/project_pull_requests/list" && url.searchParams.get("project") === "casefile-demo") {
      const pullRequests = await Promise.all(saved().map(async ({ number, branch }) => ({ key: String(number), commit: { sha: await head(branch) } })));
      return Response.json({ pullRequests });
    }
    if (url.pathname === "/api/issues/search" && url.searchParams.get("componentKeys") === "casefile-demo") {
      return Response.json({ total: 0, issues: [] });
    }
    if (url.pathname === "/api/qualitygates/project_status" && url.searchParams.get("projectKey") === "casefile-demo") {
      const id = url.searchParams.get("pullRequest") ?? "";
      if (!/^[1-9]\d{0,15}$/.test(id)) throw new Error("Invalid recorded gate pull request.");
      const pr = find({ repo: demoRepo, number: Number(id) });
      const source = await git(["show", `${await head(pr.branch)}:${moduleFile(moduleDir, "arithmetic.go")}`]);
      const failed = source.includes(firstFixMarker);
      const conditions = failed ? [{ status: "ERROR", metricKey: "recorded_first_fix" }] : [];
      return Response.json({ projectStatus: { status: failed ? "ERROR" : "OK", conditions } });
    }
    throw new Error("Unexpected recorded gate request.");
  };
  return { publisher, fetch, saved };
}
