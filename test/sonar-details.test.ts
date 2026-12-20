import assert from "node:assert/strict";
import { test } from "node:test";
import { formatFindings, summarizeGateFailure, waitForGate } from "../src/sonar.ts";
import type { GateCondition } from "../src/sonar.ts";

const project = "crew:project";
const head = "a".repeat(40);
const duplication = { status: "ERROR", metricKey: "new_duplicated_lines_density", actualValue: "5.9", comparator: "GT", errorThreshold: "3" };
const hotspot = { status: "ERROR", metricKey: "new_security_hotspots_reviewed", actualValue: "0", comparator: "LT", errorThreshold: "100" };
const coverage = { status: "ERROR", metricKey: "new_coverage", actualValue: "60", comparator: "LT", errorThreshold: "80" };
const testPath = "github/messages_test.go";
const libPath = "github/messages.go";

function component(path: string, ...measures: [string, string][]) {
  return { key: `${project}:${path}`, path, measures: measures.map(([metric, value]) => ({ metric, period: { value } })) };
}

function files(total: number, ...components: ReturnType<typeof component>[]): Response {
  return Response.json({ paging: { total }, components });
}

async function failed(conditions: GateCondition[], detail: (url: URL) => Response | Promise<Response>, timeoutMs = 2_000) {
  const result = await waitForGate({ projectKey: project, pullRequest: 2, headSha: head, timeoutMs, pollMs: 5,
    fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://sonarcloud.io");
      assert.equal(init?.redirect, "error");
      assert.ok(!init?.method || init.method === "GET");
      if (url.pathname === "/api/project_pull_requests/list") return Response.json({ pullRequests: [{ key: "2", commit: { sha: head } }] });
      if (url.pathname === "/api/qualitygates/project_status") return Response.json({ projectStatus: { status: "ERROR", conditions } });
      if (url.pathname === "/api/issues/search") return Response.json({ paging: { total: 0 }, issues: [] });
      return detail(url);
    },
  });
  assert.equal(result.status, "failed");
  return result;
}

function blocks(matches: { from: number; size: number; _ref: string }[] = []) {
  return Response.json({ files: { "1": { key: `${project}:${testPath}` }, "2": { key: `${project}:${libPath}` } }, duplications: [
    { blocks: [{ from: 730, size: 31, _ref: "1" }, { from: 700, size: 31, _ref: "1" }, { from: 30, size: 31, _ref: "2" }, ...matches] },
  ] });
}

test("locates and classifies PR duplication blocks, in the files with new duplicated lines", async () => {
  const queries: string[] = [];
  const result = await failed([duplication], (url) => {
    queries.push(url.pathname);
    assert.equal(url.searchParams.get("pullRequest"), "2");
    if (url.pathname.endsWith("/component_tree")) {
      assert.equal(url.searchParams.get("component"), project);
      assert.equal(url.searchParams.get("metricKeys"), "new_duplicated_lines");
      const page = url.searchParams.get("p");
      return page === "1" ? files(2, component(libPath, ["new_duplicated_lines", "0"]))
        : files(2, component(testPath, ["new_duplicated_lines", "31"]));
    }
    assert.equal(url.searchParams.get("key"), `${project}:${testPath}`);
    return blocks(Array.from({ length: 10 }, (_, i) => ({ from: 100 + 40 * i, size: 31, _ref: "2" })));
  });
  assert.deepEqual(queries, ["/api/measures/component_tree", "/api/measures/component_tree", "/api/duplications/show"]);
  const findings = formatFindings(result);
  assert.match(findings, /messages_test\.go lines 730-760 duplicate lines 700-730 of the same file \(test file\)/);
  assert.match(findings, /duplicate lines 30-60 of github\/messages\.go \(library code\)/);
  assert.equal(findings.match(/ duplicate lines /g)?.length, 10);
  assert.match(findings, /and 2 more\.$/);
  assert.equal(summarizeGateFailure(result), "duplicated lines 5.9% (limit 3%), github/messages_test.go 730-760");
});

test("reports hotspots to review as project context and coverage only where measured", async () => {
  const result = await failed([hotspot, coverage], (url) => {
    if (url.pathname.endsWith("/hotspots/search")) {
      assert.equal(url.searchParams.get("projectKey"), project);
      assert.equal(url.searchParams.get("status"), "TO_REVIEW");
      assert.equal(url.searchParams.get("sinceLeakPeriod"), "true");
      assert.equal(url.searchParams.has("pullRequest"), false);
      return Response.json({ paging: { total: 1 }, hotspots: [
        { component: `${project}:lib.go`, line: 42, message: "Review error handling\n\u001b[2J" },
      ] });
    }
    assert.equal(url.searchParams.get("pullRequest"), "2");
    assert.equal(url.searchParams.get("metricKeys"), "new_coverage,new_uncovered_lines,new_uncovered_conditions");
    return files(2, component("lib.go", ["new_coverage", "60"], ["new_uncovered_lines", "4"]),
      component("unmeasured.go", ["new_uncovered_lines", "9"]));
  });
  const findings = formatFindings(result);
  assert.match(findings, /Project hotspot \(not PR-confirmed\): lib\.go:42 Review error handling/);
  assert.match(findings, /lib\.go: 60% new-code coverage \(4 uncovered lines\)/);
  assert.doesNotMatch(findings, /unmeasured|\u001b/);
});

test("discards locations if the analysed commit changes after confirming the failure", async () => {
  let analyses = 0;
  const result = await waitForGate({ projectKey: project, pullRequest: 2, headSha: head, timeoutMs: 2_000, pollMs: 5,
    fetch: async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/list")) {
        return Response.json({ pullRequests: [{ key: "2", commit: { sha: ++analyses <= 2 ? head : "b".repeat(40) } }] });
      }
      if (path.endsWith("/project_status")) return Response.json({ projectStatus: { status: "ERROR", conditions: [duplication] } });
      if (path.endsWith("/search")) return Response.json({ total: 0, issues: [] });
      if (path.endsWith("/component_tree")) return files(1, component(testPath, ["new_duplicated_lines", "31"]));
      return blocks();
    },
  });
  assert.equal(analyses, 3);
  assert.equal(result.status, "failed");
  assert.doesNotMatch(formatFindings(result), /messages_test\.go/);
});

test("missing gate coverage does not trigger coverage lookups", async () => {
  let details = 0;
  const result = await failed([{ ...coverage, actualValue: undefined }], () => {
    details++;
    return files(0);
  });
  assert.equal(details, 0);
  assert.match(formatFindings(result), /new_coverage: LT 80/);
});

test("HTTP errors, malformed JSON, and stalled detail calls leave a failed gate failed", async () => {
  for (const [reply, timeout] of [
    [() => new Response(null, { status: 503 }), 2_000],
    [() => new Response("not json"), 2_000],
    [() => new Promise<Response>(() => {}), 100],
  ] as const) {
    const result = await failed([duplication], (url) => url.pathname.endsWith("/component_tree")
      ? files(1, component(testPath, ["new_duplicated_lines", "31"])) : reply(), timeout);
    assert.equal(formatFindings(result), "Quality gate failed.\n- new_duplicated_lines_density: 5.9 GT 3");
  }
});
