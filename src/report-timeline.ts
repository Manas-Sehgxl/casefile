import type { Outcome } from "./case-state.ts";
import { outcomeGroup, outcomeLabels } from "./report-outcomes.ts";
import type { ReportTimeline } from "./report-time.ts";
import { duration } from "./report-time.ts";
import { h } from "./report-html-values.ts";
import type { RuleClass } from "./report-html-values.ts";
import type { GroupedCase } from "./report-poster.ts";

const outcomes: Record<Outcome, string> = { fixed: "Fixed", fix_failed: "Not fixed", fix_unchecked: "Passed local checks",
  gate_unavailable: "SonarQube result unknown", not_reproduced: "Couldn’t reproduce", cannot_tell: "Too few details",
  reproduction_disputed: "Disputed", error: "Error" };
const percent = (value: number) => `${Math.max(0, Math.min(100, value)).toFixed(4)}%`;

function plot(label: string, description: string, content: string): string {
  return `<li><span class="cid">${label}</span><span class="track">${content}</span><span class="short">${h(description)}</span></li>`;
}

function bars(entries: ReportTimeline["idle"], group: string, ruleClass: RuleClass): string {
  return entries.map(({ left, width, label }) => `<span class="bar ${group} ${ruleClass(`left:${percent(left)};width:${percent(width)}`)}" title="${h(label)}"><span class="sr">${h(label)}</span></span>`).join("");
}

export function renderTimeline(t: ReportTimeline, cases: readonly GroupedCase[], ruleClass: RuleClass, scored = false): string {
  if (!cases.length && !t.idle.length && !t.marks.length) return "";
  const position = (left: number) => ruleClass(`left:${percent(left)}`);
  const ticks = t.ticks.map(({ left, label }) => `<span class="tick ${position(left)}">${h(label)}</span>`).join("");
  const byId = new Map(cases.map((entry) => [entry.row.id, entry]));
  const ordered = new Set([...t.cases.keys(), ...byId.keys()]);
  const rows = [...ordered].map((id) => {
    const entry = byId.get(id);
    const outcome = entry?.row.outcome;
    const label = entry ? `<a href="#${h(id)}">${h(id)}</a>` : h(id);
    const status = entry?.row.refused ? "Refused" : scored && outcome && Object.hasOwn(outcomes, outcome) ? outcomes[outcome]
      : entry ? outcomeLabels[outcomeGroup(entry.row)] : outcomeLabels.unknown;
    return plot(label, status, bars(t.cases.get(id) ?? [], `g-${entry?.group ?? "unknown"}`, ruleClass));
  });
  const waiting = duration(t.waiting);
  if (t.idle.length) rows.push(plot("Waiting", waiting, bars(t.idle, "waiting", ruleClass)));
  const markers = t.marks.map(({ left, label, kind }) => `<span class="mark ${kind} ${position(left)}" title="${h(label)}" aria-hidden="true"></span>`).join("");
  if (markers) rows.push(plot("Stops and restarts", "", markers));
  const logged = t.marks.length ? `<ul class="markers note">${t.marks.map(({ label, kind, recovery }) => `<li><i class="key ${kind}" aria-hidden="true"></i>${h(label)}${recovery ? ` — ${h(recovery)}` : ""}</li>`).join("")}</ul>` : "";
  const { finalBacklog } = t;
  const restart = finalBacklog?.restarted ? " The night stopped and restarted during this period." : "";
  const backlog = finalBacklog ? ` Waiting for new reports: ${finalBacklog.range} (${waiting}).${restart}` : "";
  return `<section class="night" aria-labelledby="timeline"><h2 id="timeline">The night, hour by hour</h2><p class="lede">Local time · ${h(t.zone)}.${h(backlog)}</p>
<div class="ticks">${ticks}</div><ol class="timeline" role="list">${rows.join("")}</ol>${logged}</section>`;
}
