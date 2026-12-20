import { checkModelSignIn } from "./model-launch.ts";
import { modelLabel } from "./model-choice.ts";
import type { ModelChoice } from "./model-choice.ts";
import { reportsFor } from "./night-config.ts";
import type { NightConfig } from "./night-config.ts";

export async function verifyModel(choice: ModelChoice | undefined, checked: Set<string>, signal?: AbortSignal): Promise<void> {
  if (!choice || checked.has(modelLabel(choice))) return;
  await checkModelSignIn(choice, signal);
  checked.add(modelLabel(choice));
}

export async function checkBacklogModels(config: NightConfig, warnings: string[], signal?: AbortSignal): Promise<Set<string>> {
  const checked = new Set<string>();
  await verifyModel(config.model, checked, signal);
  if (!config.caseModels) return checked;
  const backlog = new Set(config.targets.flatMap((target) => reportsFor(target, () => {}).map(({ number }) => `${target.name}-${number}`)));
  for (const [id, choice] of Object.entries(config.caseModels)) {
    if (backlog.has(id)) await verifyModel(choice, checked, signal);
    else warnings.push(`caseModels: ${id} is not in the backlog.`);
  }
  return checked;
}
