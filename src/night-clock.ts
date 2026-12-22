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
  function sample() {
    const before = awake();
    const bootMs = boot();
    const after = awake();
    return { before, offsetMin: bootMs - after, offsetMax: bootMs - before };
  }

  const minimumSleep = 5000;
  let baseline = sample();
  let previousAwake = baseline.before;
  let runningMs = 0;
  return () => {
    const current = sample();
    runningMs += Math.max(0, current.before - previousAwake);
    previousAwake = current.before;

    const suspended = current.offsetMin - baseline.offsetMax;
    const possibleSleep = current.offsetMax - baseline.offsetMin;
    // If the read straddles the cutoff, keep the baseline for a clearer sample.
    if (!(suspended < minimumSleep && possibleSleep >= minimumSleep)) baseline = current;
    return { runningMs: Math.floor(runningMs), sleepMs: suspended >= minimumSleep ? Math.round(suspended) : 0 };
  };
}
