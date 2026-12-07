// Applies db/schema.sql to DATABASE_URL (Neon or any Postgres). Usage: npm run db:migrate
import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (put it in .env.local or export it).");
  process.exit(1);
}

const isNeon = new URL(url).hostname.endsWith(".neon.tech");
const pg = isNeon ? null : postgres(url, { max: 1 });
const run = (stmt) => (isNeon ? neon(url).query(stmt) : pg.unsafe(stmt));

const statements = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);

for (const stmt of statements) {
  await run(stmt);
  console.log("ok:", stmt.split("\n")[0].slice(0, 80));
}
console.log(`Applied ${statements.length} statements.`);
await pg?.end();
