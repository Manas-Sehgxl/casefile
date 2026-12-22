import { asRecord, checkPrNumber } from "./publish-values.ts";
import { sonarDetailApi } from "./sonar-detail-api.ts";
import { componentPath, count, records } from "./sonar-locations.ts";

export interface GateCondition {
  status: string;
  metricKey?: string;
  comparator?: string;
  errorThreshold?: string;
  actualValue?: string;
}

export interface SonarIssue {
  key?: string;
  rule?: string;
  severity?: string;
  type?: string;
  path?: string;
  line?: number;
  message?: string;
}

export class SonarRequestError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

function retryAfterMs(header: string | null): number {
  if (header === null) return 0;
  if (/^\d+$/.test(header)) return Number(header) * 1_000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? 0 : Math.max(0, date - Date.now());
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function condition(row: Record<string, unknown>): GateCondition {
  const status = text(row.status);
  if (!status) throw new Error("Invalid SonarCloud condition status.");
  return {
    status, metricKey: text(row.metricKey), comparator: text(row.comparator),
    errorThreshold: text(row.errorThreshold), actualValue: text(row.actualValue),
  };
}

function issue(row: Record<string, unknown>, projectKey: string): SonarIssue {
  const path = componentPath(row.component, projectKey);
  const line = count(row.line) || undefined;
  return {
    key: text(row.key), rule: text(row.rule), severity: text(row.severity), type: text(row.type),
    path, line, message: text(row.message),
  };
}

function sonarGet(fetcher: typeof fetch, signal: AbortSignal) {
  const token = process.env.SONAR_TOKEN;
  return async (path: string, query: Record<string, string>): Promise<Record<string, unknown>> => {
    signal.throwIfAborted();
    const url = new URL(`/api/${path}`, "https://sonarcloud.io");
    url.search = new URLSearchParams(query).toString();
    const response = await fetcher(url, {
      signal, redirect: "error", headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) {
      const retry = response.status === 429 || response.status >= 500;
      void response.body?.cancel().catch(() => {});
      const message = `SonarCloud ${path} returned HTTP ${response.status}.`;
      throw retry ? new SonarRequestError(message, retryAfterMs(response.headers.get("Retry-After"))) : new Error(message);
    }
    const body = asRecord(await response.json());
    if (!body) throw new Error(`Invalid SonarCloud ${path} response.`);
    return body;
  };
}

function checkProjectKey(projectKey: string): void {
  if (!/^[A-Za-z0-9_.:-]{1,400}$/.test(projectKey)) throw new Error("Invalid SonarCloud project key.");
}

export async function checkSonarProject(projectKey: string, fetcher: typeof fetch, signal: AbortSignal): Promise<void> {
  checkProjectKey(projectKey);
  const result = await sonarGet(fetcher, signal)("components/show", { component: projectKey });
  if (asRecord(result.component)?.key !== projectKey) throw new Error("SonarQube project not found.");
}

export async function hasSonarMainBranchAnalysis(projectKey: string, fetcher: typeof fetch, signal: AbortSignal): Promise<boolean> {
  checkProjectKey(projectKey);
  const result = await sonarGet(fetcher, signal)("project_branches/list", { project: projectKey });
  const branches = records(result.branches);
  if (!branches.every((branch) => typeof branch.isMain === "boolean")) throw new Error("Invalid SonarCloud branch.");
  const main = branches.filter((branch) => branch.isMain === true);
  const date = text(main[0]?.analysisDate);
  return main.length === 1 && date !== undefined && Number.isFinite(Date.parse(date));
}

export function sonarApi(projectKey: string, pullRequest: number, fetcher: typeof fetch, signal: AbortSignal) {
  checkProjectKey(projectKey);
  checkPrNumber(pullRequest);
  const pr = String(pullRequest);
  const get = sonarGet(fetcher, signal);
  return {
    ...sonarDetailApi(get, projectKey, pr),
    async analysis(): Promise<{ sha?: string; date?: string; gateStatus?: string } | undefined> {
      const result = await get("project_pull_requests/list", { project: projectKey });
      const matches = records(result.pullRequests).filter((row) => row.key === pr);
      if (matches.length > 1) throw new Error("Ambiguous SonarCloud pull request.");
      const row = matches[0];
      if (!row) return undefined;
      const sha = asRecord(row.commit)?.sha;
      if (sha !== undefined && sha !== null && (typeof sha !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha))) {
        throw new Error("Invalid SonarCloud analysis commit SHA.");
      }
      return { sha: text(sha), date: text(row.analysisDate), gateStatus: text(asRecord(row.status)?.qualityGateStatus) };
    },
    async status(): Promise<{ status: "OK" | "ERROR" | "NONE"; conditions: GateCondition[] }> {
      const result = await get("qualitygates/project_status", { projectKey, pullRequest: pr });
      const row = asRecord(result.projectStatus);
      const status = row?.status;
      if (!row || (status !== "OK" && status !== "ERROR" && status !== "NONE")) throw new Error("Invalid SonarCloud quality gate status.");
      return { status, conditions: row.conditions === undefined ? [] : records(row.conditions).map(condition) };
    },
    async issues(): Promise<SonarIssue[]> {
      const issues: SonarIssue[] = [];
      const size = 100;
      for (let page = 1; ; page++) {
        const result = await get("issues/search", {
          componentKeys: projectKey, pullRequest: pr, resolved: "false", p: String(page), ps: String(size),
        });
        const total = count(result.total ?? asRecord(result.paging)?.total);
        if (total === undefined) throw new Error("Invalid SonarCloud issue total.");
        const rows = records(result.issues);
        issues.push(...rows.map((row) => issue(row, projectKey)));
        if (issues.length >= total) return issues;
        if (!rows.length) throw new Error("Incomplete SonarCloud issue page.");
      }
    },
  };
}
