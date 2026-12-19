import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { durableWrite } from "../src/durable.ts";

const families = ["schibsted-grotesk", "geist-mono", "league-spartan"];
const dir = fileURLToPath(new URL("../assets/fonts/", import.meta.url));

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Font download failed: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

mkdirSync(dir, { recursive: true });
for (const name of families) {
  const base = `https://registry.npmjs.org/@fontsource-variable/${name}`;
  const version = "5.3.1";
  const archive = await download(`${base}/-/${name}-${version}.tgz`);
  for (const [source, destination] of [[`files/${name}-latin-wght-normal.woff2`, `${name}.woff2`], ["LICENSE", `${name}-OFL.txt`]] as const) {
    const data = execFileSync("/usr/bin/tar", ["-xzOf", "-", `package/${source}`], { input: archive, env: { PATH: "/usr/bin:/bin" } });
    durableWrite(join(dir, destination), data);
  }
  console.log(`${name} ${version}`);
}
