// Run every check from the terminal. `npm run check` prints results; `npm run check -- --save` also stores them.
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { runAllChecks, saveResults } = await import("../src/lib/runner");

const started = Date.now();
const results = await runAllChecks();
const icon = { up: "✓", degraded: "!", down: "✕", unknown: "?" } as const;

for (const r of results) {
  const ms = r.latencyMs === null ? "" : `${r.latencyMs} ms`;
  console.log(`${icon[r.status]} ${r.status.padEnd(8)} ${r.targetId.padEnd(22)} ${ms.padStart(9)}  ${r.message}`);
}
console.log(`\n${results.length} checks in ${((Date.now() - started) / 1000).toFixed(1)}s`);

if (process.argv.includes("--save")) {
  const runId = await saveResults(results);
  console.log(`Saved run ${runId}`);
}
