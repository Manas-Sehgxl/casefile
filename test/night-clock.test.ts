import assert from "node:assert/strict";
import { readFile, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { nightClock, waitUntil } from "../src/night-clock.ts";
import { runNight } from "../src/night.ts";
import { readReportData } from "../src/report-data.ts";
import { fixture, loadFixtureConfig } from "./crew-fakes.ts";

const minute = 60_000;
const asleep = 161 * minute;
const fetcher: typeof fetch = async () => Response.json({ component: { key: "fixture" } });

function fakeClock() {
  let wall = Date.parse("2030-01-02T00:00:00Z");
  let awake = 0;
  return {
    now: () => wall,
    awakeNow: () => awake,
    advance(ms: number, sleepMs = 0) { awake += ms; wall += ms + sleepMs; },
  };
}

test("a wait rechecks wall time and ends as soon as its deadline passed during sleep", async () => {
  const clock = fakeClock();
  const delays: number[] = [];
  await waitUntil(clock.now() + 3 * minute, undefined, {
    ...clock, async sleep(ms) { delays.push(ms); clock.advance(minute, asleep); },
  });
  assert.deepEqual(delays, [3 * minute]);
  assert.equal(clock.awakeNow(), minute);
});

for (const [name, sleep, readBefore, readAfter, detected, nextDetected] of [
  ["slow read", 0, 7000, 8000, 0, 0],
  ["sub-five-second difference", 4999, 0, 0, 0, 0],
  ["long sleep", 8000, 0, 0, 8000, 0],
  ["five-second sleep with a slow read before the boot timestamp", 5000, 7000, 0, 5000, 0],
  ["long sleep obscured by a pause after the boot timestamp", 8000, 0, 9000, 0, 8000],
] as const) {
  test(`the night clock accounts for ${name}`, () => {
    const clock = fakeClock();
    let slow = false;
    const sample = nightClock({ ...clock, bootNow() {
      if (slow) clock.advance(readBefore);
      const boot = clock.now();
      if (slow) clock.advance(readAfter);
      return boot;
    } });
    clock.advance(10_000, sleep);
    slow = true;
    assert.deepEqual(sample(), { runningMs: 10_000, sleepMs: detected });
    slow = false;
    clock.advance(2000);
    const runningMs = 12_000 + readBefore + readAfter;
    assert.deepEqual(sample(), { runningMs, sleepMs: nextDetected });
    assert.deepEqual(sample(), { runningMs, sleepMs: 0 });
  });
}

test("sleep is logged once and excluded from minimum runtime and report totals", async (t) => {
  const { root } = await fixture(t, "", false);
  await unlink(join(root, "reports", "1000.json"));
  const config = { ...loadFixtureConfig(root), minHours: 0.05 };
  const clock = fakeClock();
  const delays: number[] = [];
  await runNight(config, {
    fetch: fetcher, ...clock,
    async sleep(ms) {
      delays.push(ms);
      if (delays.length === 1) clock.advance(minute, asleep);
      else clock.advance(ms);
    },
  });
  assert.deepEqual(delays, [3 * minute, 2 * minute]);
  const [night] = await readdir(config.runsDir);
  const nightDir = join(config.runsDir, night!);
  const log = await readFile(join(nightDir, "night.log"), "utf8");
  assert.equal(log.match(/The computer slept for 2 h 41 min/g)?.length, 1);
  const { timeline } = readReportData({ stateDir: config.stateDir, nightDir });
  assert.equal(timeline.sleep, asleep);
  assert.equal(timeline.waiting, 3 * minute);
  assert.equal(timeline.work, 0);
  assert.equal(timeline.gap, 0);
  for (const file of ["report.html", "report.md", "report-message.txt"]) {
    assert.match(await readFile(join(nightDir, file), "utf8"), /The computer slept for 2 h 41 min/);
  }
});

test("resumed nights keep awake time already recorded without counting downtime", async (t) => {
  const { root } = await fixture(t, "", false);
  await unlink(join(root, "reports", "1000.json"));
  const config = { ...loadFixtureConfig(root), minHours: 0.05 };
  const clock = fakeClock();
  const controller = new AbortController();
  await runNight(config, { ...clock, fetch: fetcher, signal: controller.signal,
    async sleep() { clock.advance(minute); controller.abort(); },
  });
  clock.advance(0, 180 * minute);
  const delays: number[] = [];
  await runNight(config, { ...clock, fetch: fetcher,
    async sleep(ms) { delays.push(ms); clock.advance(ms); },
  });
  assert.deepEqual(delays, [2 * minute]);
  const [night] = await readdir(config.runsDir);
  const { timeline } = readReportData({ stateDir: config.stateDir, nightDir: join(config.runsDir, night!) });
  assert.equal(timeline.gap, 180 * minute);
  assert.equal(timeline.waiting, 3 * minute);
  assert.equal(timeline.sleep, 0);
});
