import { asRecord, oneLine } from "./publish-values.ts";
import { componentPath, count, decimal, filePath, placeLimit, records } from "./sonar-locations.ts";
import type { GatePlace, GatePlaces } from "./sonar-locations.ts";

type Get = (path: string, query: Record<string, string>) => Promise<Record<string, unknown>>;

interface FileMeasure {
  key: string;
  path: string;
  test: boolean;
  values: Map<unknown, number>;
}

function fileMeasure(row: Record<string, unknown>, project: string): FileMeasure | undefined {
  const key = row.key;
  const path = componentPath(key, project);
  if (typeof key !== "string" || !path) return;
  const measures = records(row.measures ?? []);
  const values = new Map(measures.flatMap((measure) => {
    const period = asRecord(measure.period) ?? asRecord(Array.isArray(measure.periods) ? measure.periods[0] : undefined);
    const value = decimal(period?.value ?? measure.value);
    return value === undefined ? [] : [[measure.metric, value] as const];
  }));
  return { key, path: filePath(row.path) ?? path, test: row.qualifier === "UTS" || path.endsWith("_test.go"), values };
}

async function fileMeasures(get: Get, project: string, pr: string, metrics: string[]): Promise<FileMeasure[]> {
  const files: FileMeasure[] = [];
  let seen = 0;
  for (let page = 1; ; page++) {
    const response = await get("measures/component_tree", {
      component: project, pullRequest: pr, strategy: "leaves", qualifiers: "FIL,UTS",
      metricKeys: metrics.join(","), p: String(page), ps: "100",
    });
    const total = count(asRecord(response.paging)?.total);
    const rows = records(response.components);
    files.push(...rows.flatMap((row) => fileMeasure(row, project) ?? []));
    seen += rows.length;
    if (total === undefined) throw new Error("Invalid SonarCloud component total.");
    if (seen >= total) return files;
    if (!rows.length) throw new Error("Incomplete SonarCloud component page.");
  }
}

interface Block { key: string; path: string; project: string; position: string; test: boolean }

function block(row: Record<string, unknown>, files: Record<string, unknown>, current: FileMeasure, project: string): Block | undefined {
  const ref = row._ref;
  const metadata = typeof ref === "string" && Object.hasOwn(files, ref) ? asRecord(files[ref]) : undefined;
  const key = metadata?.key;
  if (typeof key !== "string") return;
  const owner = typeof metadata?.project === "string" && /^[A-Za-z0-9_.:-]{1,400}$/.test(metadata.project) ? metadata.project : project;
  const path = key === current.key ? current.path : componentPath(key, owner) ?? filePath(metadata?.name);
  const from = count(row.from);
  const size = count(row.size);
  if (!path || !from || !size || !Number.isSafeInteger(from + size - 1)) return;
  return { key, path, project: owner, position: size === 1 ? String(from) : `${from}-${from + size - 1}`,
    test: key === current.key ? current.test : path.endsWith("_test.go") };
}

function codeKind(test: boolean): string { return test ? "test file" : "library code"; }

function duplicatePlaces(response: Record<string, unknown>, current: FileMeasure, project: string): GatePlace[] {
  const files = asRecord(response.files) ?? {};
  return records(response.duplications).flatMap(({ blocks }) => {
    const locations = records(blocks).flatMap((row) => block(row, files, current, project) ?? []);
    const source = locations.find(({ key }) => key === current.key);
    if (!source) return [];
    return locations.filter((other) => other.key !== source.key || other.position !== source.position).map((other) => {
      const same = source.key === other.key;
      const target = same ? "the same file" : `${other.path} (${codeKind(other.test)}${other.project === project ? "" : `, project ${other.project}`})`;
      return { path: source.path, position: source.position,
        description: `${source.path} lines ${source.position} duplicate lines ${other.position} of ${target} (${codeKind(source.test)}${same ? "" : " at source"})` };
    });
  });
}

function places(metric: string, rows: GatePlace[]): GatePlaces {
  return { metric, places: rows.slice(0, placeLimit), total: rows.length };
}

export function sonarDetailApi(get: Get, project: string, pr: string) {
  return {
    async duplication(metric: string): Promise<GatePlaces> {
      const key = metric.startsWith("new_") ? "new_duplicated_lines" : "duplicated_lines";
      const files = (await fileMeasures(get, project, pr, [key])).filter((file) => (file.values.get(key) ?? 0) > 0);
      files.sort((a, b) => b.values.get(key)! - a.values.get(key)!);
      const rows = new Map<string, GatePlace>();
      for (const file of files) {
        const response = await get("duplications/show", { key: file.key, pullRequest: pr });
        for (const place of duplicatePlaces(response, file, project)) rows.set(place.description, place);
      }
      return places(metric, [...rows.values()]);
    },
    async coverage(metric: string): Promise<GatePlaces> {
      const prefix = metric.startsWith("new_") ? "new_" : "";
      const lineKey = `${prefix}uncovered_lines`;
      const conditionKey = `${prefix}uncovered_conditions`;
      const files = await fileMeasures(get, project, pr, [metric, lineKey, conditionKey]);
      const rows = files.flatMap(({ path, values }) => {
        const percentage = values.get(metric);
        if (percentage === undefined || percentage >= 100) return [];
        const lines = values.get(lineKey);
        const conditions = values.get(conditionKey);
        const gaps = [lines && `${lines} uncovered ${lines === 1 ? "line" : "lines"}`,
          conditions && `${conditions} uncovered ${conditions === 1 ? "condition" : "conditions"}`].filter(Boolean).join(", ");
        return [{ path, percentage, description: `${path}: ${percentage}%${prefix ? " new-code" : ""} coverage${gaps ? ` (${gaps})` : ""}` }];
      }).sort((a, b) => a.percentage - b.percentage);
      return places(metric, rows.map(({ path, description }) => ({ path, description })));
    },
    async hotspots(metric: string): Promise<GatePlaces> {
      // Cloud's public hotspot search has no PR filter; label these as project context.
      const response = await get("hotspots/search", { projectKey: project, status: "TO_REVIEW",
        sinceLeakPeriod: String(metric.startsWith("new_")), p: "1", ps: String(placeLimit) });
      const total = count(asRecord(response.paging)?.total);
      if (total === undefined) throw new Error("Invalid SonarCloud hotspot total.");
      const rows = records(response.hotspots).flatMap((row) => {
        const path = componentPath(row.component, project);
        const line = count(row.line) || count(asRecord(row.textRange)?.startLine);
        if (!path || !line || typeof row.message !== "string") return [];
        return [{ path, position: String(line), description: `Project hotspot (not PR-confirmed): ${path}:${line} ${oneLine(row.message)}` }];
      });
      return { ...places(metric, rows), total: Math.max(rows.length, total) };
    },
  };
}
