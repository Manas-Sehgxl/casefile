import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { checkPath } from "../src/history-git.ts";
import { confinedDirectory } from "../src/night-paths.ts";
import { checkoutModuleDir } from "../src/module-dir.ts";

function mount(args: string[], suffix: string): string {
  const value = args.find((arg, i) => args[i - 1] === "-v" && arg.endsWith(suffix));
  if (!value) throw new Error("Missing demo mount.");
  const dir = realpathSync(value.slice(0, -suffix.length));
  checkPath(dir);
  const root = process.env.CASEFILE_DEMO_WORK;
  if (!root || !isAbsolute(root)) throw new Error("Expected an absolute demo state directory.");
  checkPath(root);
  return confinedDirectory(realpathSync.native(root), dir);
}

function main(args: string[]): number {
  if (args[0] === "kill") return 0;
  const go = args.slice(args.indexOf("docker.io/library/golang:1.26") + 1);
  if (args[0] !== "run" || args[args.indexOf("--network") + 1] !== "none" || go[0] !== "go" || !["vet", "test"].includes(go[1] ?? "")) {
    throw new Error("Only offline Go checks are allowed in the demo.");
  }
  const work = args[args.indexOf("-w") + 1];
  if (!args.includes("-w") || !work || (work !== "/work" && !work.startsWith("/work/"))) throw new Error("Invalid demo work directory.");
  const dir = checkoutModuleDir(mount(args, ":/work"), work === "/work" ? "." : work.slice(6));
  if (!dir) throw new Error("Missing demo Go module directory.");
  const cache = mount(args, ":/cache");
  const executable = process.env.CASEFILE_DEMO_GO;
  if (!executable) throw new Error("No local Go executable configured.");
  checkPath(executable);
  if (!isAbsolute(executable)) throw new Error("Expected an absolute Go executable path.");
  const result = spawnSync(executable, go.slice(1), { cwd: dir, stdio: "inherit", env: {
    PATH: process.env.PATH, HOME: cache, GOCACHE: join(cache, "build"), GOPATH: join(cache, "go"),
    GOMAXPROCS: "2", GOFLAGS: "-p=2", GOPROXY: "off", GOSUMDB: "off", GOTOOLCHAIN: "local",
    GOTELEMETRY: "off", GOENV: "off", GOWORK: "off", CGO_ENABLED: "0",
  } });
  if (result.error) throw result.error;
  return result.status ?? 125;
}

process.exitCode = main(process.argv.slice(2));
