import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveProgram } from "./programs.ts";

// Only the night owns the write end. EOF also releases the inhibitor after SIGKILL.
const hold = 'process.stdout.write("ready\\n"); process.stdin.resume();';

function inhibitorPath(executable?: string): string | undefined {
  if (process.platform !== "linux") return;
  try { return resolveProgram("systemd-inhibit", executable); }
  catch { return; }
}

export async function holdSleepInhibitor(executable?: string, warn = console.warn, target = "casefile"): Promise<() => void> {
  const warning = `${target}: Could not inhibit sleep and idle. Keep this computer awake while the night runs.`;
  const path = inhibitorPath(executable);
  if (path === undefined) { warn(warning); return () => {}; }
  const child = spawn(path, ["--what=sleep:idle", "--mode=block", "--who=casefile", "--why=Casefile night is running",
    "--", process.execPath, "--eval", hold], { stdio: ["pipe", "pipe", "ignore"] });
  const release = () => child.stdin.end();
  child.stdin.on("error", () => {});
  let released = false;
  let warned = false;
  const failed = () => {
    if (!released && !warned) { warned = true; warn(warning); }
  };
  await new Promise<void>((resolve) => {
    const settled = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { failed(); release(); child.kill(); settled(); }, 5000);
    child.once("error", () => { failed(); settled(); });
    child.once("close", () => { failed(); settled(); });
    child.stdout.once("data", settled);
  });
  return () => { released = true; release(); };
}

function readSupply(dir: string, field: "type" | "status" | "capacity"): string | undefined {
  try { return readFileSync(join(dir, field), "utf8").trim(); }
  catch { return; }
}

export function batteryWarning(root = "/sys/class/power_supply", target = "casefile"): string | undefined {
  let entries: string[];
  try { entries = readdirSync(root); } catch { return; }
  const batteries = entries.map((name) => join(root, name))
    .filter((dir) => readSupply(dir, "type") === "Battery" && readSupply(dir, "status") === "Discharging");
  if (!batteries.length) return;
  const charge = batteries.map((dir) => readSupply(dir, "capacity") ?? "")
    .filter((value) => /^\d{1,3}$/.test(value) && Number(value) <= 100).map(Number);
  return `${target}: Running on battery (${charge.length ? `${Math.min(...charge)}% charge` : "charge unavailable"}). Plug in before leaving the night running.`;
}
