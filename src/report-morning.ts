import type { ReportCase } from "./report-cases.ts";
import type { ReportData } from "./report-data.ts";
import type { GroupedCase } from "./report-poster.ts";
import { facts, h, inlineCode, link, text } from "./report-html-values.ts";
import { buildSbar } from "./report-sbar.ts";
import { modelLabel, refusalMessage } from "./model-choice.ts";
import { caseGroupLabel, shape } from "./report-shapes.ts";
import type { Group } from "./report-shapes.ts";
import type { ScoreCase } from "./score-data.ts";
import { resultLabel } from "./score-view.ts";
import { addedPatchWords, patchWords, renderPatch } from "./report-patch-html.ts";
import type { ReportPatch } from "./report-patch.ts";
import { duration, short } from "./report-time.ts";

const rank: Partial<Record<Group, number>> = { wrong: 0, waiting: 1, rejected: 1, gate: 1, more: 2, match: 3, nocmp: 4, fixed: 5 };
type Scores = ReadonlyMap<string, ScoreCase>;

export function orderedPullRequests(cases: readonly GroupedCase[]): GroupedCase[] {
  return cases.filter(({ row }) => row.pr).sort((a, b) => (rank[a.group] ?? 6) - (rank[b.group] ?? 6));
}

function firstWrong(cases: readonly GroupedCase[], scores: Scores): GroupedCase | undefined {
  const first = orderedPullRequests(cases)[0];
  return first?.group === "wrong" && scores.has(first.row.id) ? first : undefined;
}

export function renderFirstWrongLink(data: ReportData, cases: readonly GroupedCase[], scores: Scores): string {
  const first = firstWrong(cases, scores);
  if (!first?.row.pr?.number) return "";
  const hasPatch = Boolean(data.patches?.crew[first.row.id]);
  const href = hasPatch ? "#first" : "#needs";
  const checks = hasPatch ? "The checks passed, but the score says that the fix is wrong." : "The score says that the fix is wrong.";
  return `<p class="first">${link(`Start with pull request #${h(first.row.pr.number)}`, href)}${h(checks)}</p>`;
}

function recordedCheck(label: string, passed: boolean): string {
  return `<li class="${passed ? "pass" : "fail"}">${shape(passed ? "fixed" : "error")}<span>${h(label)}</span></li>`;
}

type NightCheckData = NonNullable<ReportCase["checks"]>;

function reproductionCheck(checks: NightCheckData): string | undefined {
  return checks.reproductionChecked ? recordedCheck("The new test failed 3 of 3 times before the fix", checks.reproduced) : undefined;
}

function localCheck(checks: NightCheckData): string | undefined {
  if (!checks.local) return;
  const labels = {
    passed: "The fix passed local tests and go vet",
    "test failures": "The project’s tests found new failures",
    "vet findings": "go vet found new issues",
    "reproduction failed": "The new test did not pass with the fix",
    incomplete: "Local checks did not finish",
  } as const;
  return recordedCheck(labels[checks.local], checks.local === "passed");
}

function skepticCheck(checks: NightCheckData): string | undefined {
  return checks.skeptic ? recordedCheck("The Skeptic agreed that the test checks the same bug", checks.skeptic === "same_bug") : undefined;
}

function gateCheck(checks: NightCheckData): string | undefined {
  return checks.gate ? recordedCheck(`The SonarQube gate ${checks.gate.result}`, checks.gate.result === "passed") : undefined;
}

function checksFailed(checks: NightCheckData): boolean {
  return Boolean((checks.reproductionChecked && !checks.reproduced) ||
    (checks.local && checks.local !== "passed") || (checks.skeptic && checks.skeptic !== "same_bug") ||
    (checks.gate && checks.gate.result !== "passed"));
}

function nightChecks(row: ReportCase): { rows: string[]; failed: boolean } {
  const checks = row.checks;
  if (!checks) return { rows: [], failed: false };
  const rows = [reproductionCheck(checks), localCheck(checks), skepticCheck(checks), gateCheck(checks)]
    .filter((row): row is string => Boolean(row));
  return { rows, failed: checksFailed(checks) };
}

function crossChecks(score: ScoreCase): string {
  const rows: string[] = [];
  if (score.b?.kind === "pass" || score.b?.kind === "fail") {
    rows.push(recordedCheck(`The crew’s test ${score.b.kind === "pass" ? "passes" : "fails"} on the maintainers’ fix`, score.b.kind === "pass"));
  }
  if (score.a?.kind === "pass" || score.a?.kind === "fail") {
    rows.push(recordedCheck(`The maintainers’ test ${score.a.kind === "pass" ? "passes" : "fails"} on the crew’s fix`, score.a.kind === "pass"));
  }
  return rows.join("");
}

function onlyWords(crew: ReportPatch, maintainers: ReportPatch): { crew: Set<string>; maintainers: Set<string> } {
  const crewWords = patchWords(crew);
  const maintainerWords = patchWords(maintainers);
  return {
    crew: new Set([...addedPatchWords(crew)].filter((word) => !maintainerWords.has(word))),
    maintainers: new Set([...addedPatchWords(maintainers)].filter((word) => !crewWords.has(word))),
  };
}

function patchPair(row: ReportCase, data: ReportData): string {
  const crew = data.patches?.crew[row.id];
  if (!crew) return "";
  const theirs = data.patches?.maintainers[row.id];
  const names = theirs ? onlyWords(crew, theirs) : undefined;
  const mark = Boolean(names?.crew.size && names.maintainers.size);
  const crewDiff = renderPatch(crew, "The crew’s fix", 46, mark ? names!.crew : new Set(), mark ? "bad" : undefined);
  const theirDiff = theirs ? renderPatch(theirs, "The maintainers’ fix", 46, mark ? names!.maintainers : new Set(), mark ? "good" : undefined) : "";
  return `<div class="versus"><figure><figcaption>The crew’s fix <span>${row.pr ? link(`Pull request #${h(row.pr.number ?? "")}`, row.pr.url) : ""}</span></figcaption>${crewDiff}</figure>${theirs ? `<figure><figcaption>The maintainers’ fix <span><code>${h(theirs.sha.slice(0, 7))}</code></span></figcaption>${theirDiff}</figure>` : ""}</div>${mark ? '<p class="note">The marks show names that only one side uses.</p>' : ""}`;
}

function firstCase(row: ReportCase, score: ScoreCase, data: ReportData): string {
  const checks = nightChecks(row);
  const label = checks.failed ? "This fix is wrong." : "Every check passed. This fix is still wrong.";
  const recorded = checks.rows.length ? checks.rows.join("") : '<li>No night checks were recorded.</li>';
  const scoreRows = crossChecks(score);
  return `<section class="first-case" aria-labelledby="first"><h2 id="first">${label}</h2><p class="lede">${inlineCode(row.title)} · ${text(row.id)}</p><div class="verdicts"><div><h3>What the crew knew at night</h3><ul>${recorded}</ul></div><div><h3>What the score found in the morning</h3><ul>${scoreRows}</ul></div></div>${patchPair(row, data)}<p class="next"><b>What to do</b> ${h(buildSbar(row, score).recommendation)}</p></section>`;
}

export function renderFirstCase(data: ReportData, cases: readonly GroupedCase[], scores: Scores): string {
  const first = firstWrong(cases, scores);
  const score = first && scores.get(first.row.id);
  return first && score && data.patches?.crew[first.row.id] ? firstCase(first.row, score, data) : "";
}

function relay(data: ReportData, id: string, ruleClass: (declarations: string) => string): string {
  const spans = data.stepTimes?.spans.filter((span) => span.caseId === id) ?? [];
  const names = new Map([["read", "Reader"], ["reproduce", "Reproducer"], ["challenge", "Skeptic"], ["history", "History"], ["fix", "Fixer"], ["verify", "Tests"], ["gate", "SonarQube"]]);
  const totals = new Map<string, number>();
  for (const span of spans) totals.set(span.step, (totals.get(span.step) ?? 0) + span.end - span.start);
  const parts = [...names].flatMap(([step, label]) => {
    const ms = totals.get(step) ?? 0;
    return ms > 0 ? [`<li class="${ruleClass(`flex-grow:${Math.max(1, Math.sqrt(ms / 1000)).toFixed(2)}`)}"><span>${label}</span><b>${short(ms)}</b></li>`] : [];
  });
  return parts.length ? `<ol class="relay" role="list" aria-label="Time for each step">${parts.join("")}</ol>` : "";
}

function reviewFacts(row: ReportCase, handover: ReturnType<typeof buildSbar>): string {
  const rows = [["Expected", row.expected], ["Observed", row.actual],
    ["Since", row.culprit ? `Commit ${row.culprit.sha.slice(0, 7)}${row.culprit.subject ? `, “${row.culprit.subject}”` : ""}`
      : row.historyKind === "always_broken" ? "Every release that the crew could test" : row.historyStatus],
    ["Checks", handover.assessment], ["Next", handover.recommendation]] as const;
  return facts(rows.filter(([, value]) => value).map(([key, value]) => [key, inlineCode(value!)]), "brief");
}

function reviewProof(row: ReportCase, patch: ReportPatch | undefined): string {
  const failure = row.failure ? `<h3>The test that proves it</h3><p class="failure"><code>${h(row.failure.line.slice(0, 220))}${row.failure.line.length > 220 ? "…" : ""}</code></p>` : "";
  const source = row.source ? `<details class="src"><summary>See the test</summary><pre class="diff"><code>${h(row.source)}</code></pre></details>` : "";
  const fix = patch ? `<h3>The fix</h3>${renderPatch(patch, "The fix", 40)}` : "";
  return `${failure}${source}${fix}`;
}

function reviewNotes(row: ReportCase, data: ReportData): string {
  const showRefusal = !row.refused || data.mixedModels;
  const notes = [showRefusal ? row.status : undefined, showRefusal ? row.reason : undefined,
    row.fixedGateFinding, row.historyStatus,
    row.plainTitle && row.plainTitle !== row.title ? `Report: ${row.plainTitle}` : undefined,
    data.mixedModels ? `Model: ${modelLabel(row.model)}` : undefined,
    row.titleRefused && showRefusal ? `Reporter: ${refusalMessage(row.model)}` : undefined].filter((line): line is string => !!line);
  return notes.length ? `<div class="case-notes">${notes.map((line) => `<p>${h(line)}</p>`).join("")}</div>` : "";
}

function reviewRow({ row, group }: GroupedCase, data: ReportData, scores: Scores, ruleClass: (declarations: string) => string): string {
  const patch = data.patches?.crew[row.id];
  const score = scores.get(row.id);
  const handover = buildSbar(row, score);
  const label = group === "wrong" ? "Wrong" : score ? resultLabel(score.result) : caseGroupLabel(row, group);
  const pr = row.pr ? link(`${row.outcome === "fixed" ? "Review" : "Draft"} ${row.pr.number ? `#${h(row.pr.number)}` : ""}`.trim(), row.pr.url) : "";
  const durationText = data.stepTimes ? short(data.stepTimes.spans.filter(({ caseId }) => caseId === row.id).reduce((sum, span) => sum + span.end - span.start, 0)) : "Time not recorded";
  return `<li class="r-${group}"><details><summary>${shape(group)}<span class="ttl">${inlineCode(row.title)}<span class="cid">${text(row.id)} · ${durationText}</span></span><span class="sc">${h(label)}</span><span class="pr">${pr}</span><svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4"/></svg></summary><div class="dossier" id="${h(row.id)}">${relay(data, row.id, ruleClass)}<div class="cols">${reviewFacts(row, handover)}<div class="proof">${reviewProof(row, patch)}</div></div>${reviewNotes(row, data)}</div></details></li>`;
}

export function renderReviewList(data: ReportData, cases: readonly GroupedCase[], scores: Scores, ruleClass: (declarations: string) => string): string {
  const prs = orderedPullRequests(cases);
  if (!prs.length) return "";
  return `<section class="results" aria-labelledby="needs"><h2 id="needs">${prs.length} pull request${prs.length === 1 ? "" : "s"} to review</h2><p class="lede">The order is by risk. Open one to see its fix, its test and its checks.</p><ol class="case-list" role="list">${prs.map((entry) => reviewRow(entry, data, scores, ruleClass)).join("")}</ol></section>`;
}

function plainRow(entry: GroupedCase, reason: string, mixedModels?: boolean): string {
  const { row, group } = entry;
  const model = mixedModels ? ` Model: ${modelLabel(row.model)}.` : "";
  const showRefusal = !row.refused || mixedModels;
  const label = showRefusal ? `<b>${h(caseGroupLabel(row, group))}.</b> ` : "";
  const details = showRefusal ? `${inlineCode(reason)}${h(model)}` : "";
  const why = details ? `<span class="why">${label}${details}</span>` : "";
  return `<li id="${h(row.id)}">${shape(group)}<span class="ttl">${inlineCode(row.title)}<span class="cid">${text(row.id)}</span>${why}</span></li>`;
}

function plainList(rows: GroupedCase[], reason: (entry: GroupedCase) => string, mixedModels?: boolean, className = ""): string {
  if (!rows.length) return "";
  return `<ul class="plain ${className}">${rows.map((entry) => plainRow(entry, reason(entry), mixedModels)).join("")}</ul>`;
}

function declinedSection(rows: GroupedCase[], scores: Scores, mixedModels?: boolean): string {
  if (!rows.length) return "";
  return `<h3>The crew declined ${rows.length}</h3><p class="lede">Ask for the missing detail before trying again.</p>${plainList(rows, ({ row }) => buildSbar(row, scores.get(row.id)).recommendation, mixedModels)}`;
}

function refusedSection(rows: GroupedCase[], mixedModels?: boolean): string {
  if (!rows.length) return "";
  return `<h3>The model provider refused ${rows.length}</h3><p class="lede">The crew does not change refused words to try again. Reproduce these by hand, or choose another model.</p>${plainList(rows, ({ row }) => refusalMessage(row.model), mixedModels, "two")}`;
}

function otherSection(rows: GroupedCase[], mixedModels?: boolean): string {
  if (!rows.length) return "";
  return `<h3>Other outcomes ${rows.length}</h3>${plainList(rows, ({ row }) => row.reason ?? row.fixedGateFinding ?? row.historyStatus ?? row.status, mixedModels)}`;
}

function noFixSection(entries: GroupedCase[], scores: Scores, mixedModels?: boolean): string {
  if (!entries.length) return "";
  const declined = entries.filter(({ row }) => row.outcome === "cannot_tell" && !row.refused);
  const refused = entries.filter(({ row }) => row.refused);
  const other = entries.filter(({ row }) => row.outcome !== "cannot_tell" && !row.refused);
  const noun = entries.length === 1 ? "report" : "reports";
  return `<section class="nofix" aria-labelledby="cold"><h2 id="cold">${entries.length} ${noun} without a fix</h2>${declinedSection(declined, scores, mixedModels)}${refusedSection(refused, mixedModels)}${otherSection(other, mixedModels)}</section>`;
}

function noPullRequestFixes(cases: readonly GroupedCase[], mixedModels?: boolean): string {
  const fixed = cases.filter(({ row }) => !row.pr && row.outcome === "fixed");
  return fixed.length ? `<section class="without-pr" aria-labelledby="without-pr"><h2 id="without-pr">Fixes without a pull request</h2>${plainList(fixed, ({ row }) => row.status, mixedModels)}</section>` : "";
}

export function renderNoFix(data: ReportData, cases: readonly GroupedCase[], scores: Scores): string {
  const entries = cases.filter(({ row }) => !row.pr && row.outcome !== "fixed");
  return `${noFixSection(entries, scores, data.mixedModels)}${noPullRequestFixes(cases, data.mixedModels)}`;
}

export function renderRecords(data: ReportData): string {
  const rows = [...(data.supervision ?? []), ...data.closing, ...data.notes];
  const content = rows.length ? rows.map((line) => `<p>${h(line)}</p>`).join("") : "<p>No supervisor events or usage were recorded.</p>";
  return `<section class="records" aria-labelledby="records"><h2 id="records" class="sr">Records</h2><details class="more"><summary>Supervisor log and usage</summary>${content}</details></section>`;
}
