import assert from "node:assert/strict";
import { test } from "node:test";
import { formatFindings, isGatePass, waitForGate } from "../src/sonar.ts";
import type { GateOptions } from "../src/sonar.ts";

const head = "a".repeat(40);
const old = "b".repeat(40);
const defaults = { projectKey: "crew:project", pullRequest: 2, headSha: head, timeoutMs: 2_000, pollMs: 5 };

function api(handle: (path: string, params: URLSearchParams, init?: RequestInit) => Response): NonNullable<GateOptions["fetch"]> {
  return async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://sonarcloud.io");
    return handle(url.pathname, url.searchParams, init);
  };
}

function analysis(sha?: string, status?: string): Response {
  return Response.json({ pullRequests: [{ key: "1", commit: { sha: head } }, {
    key: "2", commit: { sha }, status: { qualityGateStatus: status },
  }] });
}

function passing(path: string): Response {
  if (path.endsWith("/list")) return analysis(head);
  if (path.endsWith("/project_status")) return Response.json({ projectStatus: { status: "OK" } });
  if (path.endsWith("/search")) return Response.json({ total: 0, issues: [] });
  return new Response(null, { status: 404 });
}

test("ignores the previous commit and a contradictory verdict for the requested commit", async () => {
  let lists = 0;
  let statuses = 0;
  let issueQueries = 0;
  const result = await waitForGate({ ...defaults, fetch: api((path) => {
    if (path.endsWith("/list")) return ++lists === 1 ? analysis(old) : analysis(head, "ERROR");
    if (path.endsWith("/project_status")) {
      return Response.json({ projectStatus: { status: ++statuses === 1 ? "OK" : "ERROR" } });
    }
    issueQueries++;
    return Response.json({ total: 0, issues: [] });
  }) });
  assert.equal(result.status, "failed");
  assert.equal(lists, 4);
  assert.equal(statuses, 2);
  assert.equal(issueQueries, 1);
});

test("does not accept details if the analysis changed while reading them", async () => {
  let lists = 0;
  const result = await waitForGate({ ...defaults, timeoutMs: 80, fetch: api((path) => {
    if (path.endsWith("/list")) return analysis(++lists === 1 ? head : old);
    return passing(path);
  }) });
  assert.equal(result.status, "unavailable");
  assert.match(result.reason, /timed out/);
  assert.ok(lists >= 2);
});

test("retries 429 and 5xx and gives Retry-After precedence over the poll interval", async () => {
  let lists = 0;
  const started = performance.now();
  let retriedAt = 0;
  const result = await waitForGate({ ...defaults, timeoutMs: 4_000, fetch: api((path, query) => {
    if (path.endsWith("/list")) {
      assert.equal(query.get("project"), defaults.projectKey);
      lists++;
      if (lists === 1) return new Response(null, { status: 429, headers: { "Retry-After": "1" } });
      if (lists === 2) {
        retriedAt = performance.now();
        return new Response(null, { status: 503 });
      }
    }
    return passing(path);
  }) });
  assert.ok(isGatePass(result, head));
  assert.ok(!isGatePass(result, old));
  assert.ok(retriedAt - started >= 990);
  assert.equal(lists, 4);
});

test("collects all issue pages and formats failures without terminal controls", async () => {
  const requests: string[] = [];
  const result = await waitForGate({ ...defaults, fetch: api((path, query) => {
    if (path.endsWith("/list")) return analysis(head);
    if (path.endsWith("/project_status")) {
      assert.equal(query.get("pullRequest"), "2");
      return Response.json({ projectStatus: { status: "ERROR", conditions: [
        { status: "OK", metricKey: "security" },
        { status: "ERROR", metricKey: "coverage", comparator: "LT", actualValue: "60", errorThreshold: "80" },
      ] } });
    }
    if (path.endsWith("/component_tree")) return Response.json({ paging: { total: 0 }, components: [] });
    assert.equal(query.get("resolved"), "false");
    assert.equal(query.get("componentKeys"), defaults.projectKey);
    const page = query.get("p") ?? "";
    requests.push(page);
    return Response.json({ total: 2, issues: [{ key: page, component: "crew:project:folder/file.go",
      line: Number(page), rule: "go:S1", message: "First\n\x1b[2J Second" }] });
  }) });
  assert.deepEqual(requests, ["1", "2"]);
  assert.equal(result.status, "failed");
  assert.equal(formatFindings(result), ["Quality gate failed.", "- coverage: 60 LT 80",
    "- folder/file.go:1 go:S1: First [2J Second", "- folder/file.go:2 go:S1: First [2J Second"].join("\n"));
});

test("uses only the exact-SHA check when analysis metadata omits the commit", async () => {
  let checks = 0;
  const result = await waitForGate({ ...defaults, fetch: api((path) => {
    assert.ok(path.endsWith("/list"));
    return analysis();
  }), githubCheck: async (sha, signal) => {
    assert.equal(sha, head);
    assert.ok(!signal.aborted);
    return { headSha: ++checks === 1 ? old : head, status: "passed" };
  } });
  assert.ok(isGatePass(result, head));
  assert.equal(checks, 2);
  assert.deepEqual(result.issues, []);
});

test("gate heartbeats are one minute apart and stop on cancellation", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const started = Promise.withResolvers<void>();
  const controller = new AbortController();
  const heartbeats: string[] = [];
  const result = waitForGate({ ...defaults, timeoutMs: 10_000, pollMs: 9_000, signal: controller.signal,
    fetch: api(() => analysis(old)), onActivity: () => started.resolve(), onHeartbeat: (activity) => heartbeats.push(activity),
  });
  await started.promise;
  t.mock.timers.tick(59_999);
  assert.deepEqual(heartbeats, []);
  t.mock.timers.tick(1);
  assert.deepEqual(heartbeats, ["waiting"]);
  t.mock.timers.tick(60_000);
  assert.deepEqual(heartbeats, ["waiting", "waiting"]);
  controller.abort();
  assert.equal((await result).status, "unavailable");
  t.mock.timers.tick(60_000);
  assert.equal(heartbeats.length, 2);
});

test("times out even if an injected fetch hangs and respects cancellation", async () => {
  const fetch: typeof globalThis.fetch = () => new Promise(() => {});
  assert.equal((await waitForGate({ ...defaults, timeoutMs: 20, fetch })).status, "unavailable");
  const controller = new AbortController();
  const running = waitForGate({ ...defaults, signal: controller.signal, fetch });
  controller.abort();
  assert.deepEqual(await running, { status: "unavailable", reason: "Quality gate wait cancelled." });
});

test("missing or malformed analysis does not authorise a pass", async () => {
  let calls = 0;
  const result = await waitForGate({ ...defaults, timeoutMs: 60, fetch: api(() =>
    ++calls === 1 ? Response.json({ pullRequests: [] }) : analysis("not-a-sha")), githubCheck: async () => {
    assert.fail("Fallback is only for an existing analysis with no SHA");
  } });
  assert.equal(result.status, "unavailable");
  assert.match(result.reason, /Invalid SonarCloud analysis commit SHA/);
});
