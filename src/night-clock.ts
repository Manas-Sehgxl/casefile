import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

export interface NightClockOptions {
  now?: () => number;
  awakeNow?: () => number;
  bootNow?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>;
}

export async function waitUntil(deadline: number, signal?: AbortSignal, clock: NightClockOptions = {}): Promise<void> {
  const now = clock.now ?? Date.now;
  while (true) {
    signal?.throwIfAborted();
    const left = deadline - now();
    if (left <= 0) return;
    if (clock.sleep) await clock.sleep(left, signal);
    else await delay(Math.min(left, 1000), undefined, { signal });
  }
}

function bootTime(): number {
  try { return Number.parseFloat(readFileSync("/proc/uptime", "utf8")) * 1000; }
  catch { return Number.NaN; }
}

export function nightClock(options: NightClockOptions): () => { runningMs: number; sleepMs: number } {
  const awake = options.awakeNow ?? options.now ?? (() => performance.now());
  // Linux uptime includes suspend, but the monotonic clock used by Node's timers does not.
  const boot = options.bootNow ?? (options.now || process.platform !== "linux" ? options.now ?? Date.now : bootTime);
  let previousAwake = awake();
  let previousBoot = boot();
  let runningMs = 0;
  return () => {
    const currentAwake = awake();
    const currentBoot = boot();
    const elapsed = Math.max(0, currentAwake - previousAwake);
    const suspended = currentBoot - previousBoot - elapsed;
    previousAwake = currentAwake;
    previousBoot = currentBoot;
    runningMs += elapsed;
    return { runningMs: Math.floor(runningMs), sleepMs: suspended >= 100 ? Math.round(suspended) : 0 };
  };
}
