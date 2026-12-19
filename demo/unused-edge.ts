import { demoRepo } from "./fixture.ts";

const [command, hostFlag, host, methodFlag, method, endpoint] = process.argv.slice(2);
if (command !== "api" || hostFlag !== "--hostname" || host !== "github.com" || methodFlag !== "--method" || method !== "GET") {
  throw new Error("Unexpected recorded GitHub command.");
}
const repo = `repos/${demoRepo}`;
const sha = "a".repeat(40);
if (endpoint === repo) console.log(JSON.stringify({ full_name: demoRepo, fork: true, default_branch: "main" }));
else if (endpoint === `${repo}/git/ref/heads/main`) console.log(JSON.stringify({ object: { sha } }));
else if (endpoint === `${repo}/commits/${sha}/check-suites`) {
  console.log(JSON.stringify([{ check_suites: [{ app: { slug: "sonarqubecloud" } }] }]));
} else throw new Error("Unexpected recorded GitHub API endpoint.");
