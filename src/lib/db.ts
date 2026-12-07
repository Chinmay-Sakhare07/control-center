import { neon } from "@neondatabase/serverless";
import postgres from "postgres";

/** Tagged-template SQL that resolves to rows — the subset both drivers share. */
export type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Record<string, unknown>[]>;

let client: Sql | null = null;

/**
 * Neon (production, on Vercel): the serverless HTTP driver — no pool to manage.
 * Anything else (e.g. a local Docker Postgres): postgres.js over TCP.
 */
export function sql(): Sql {
  if (!client) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    if (new URL(url).hostname.endsWith(".neon.tech")) {
      client = neon(url) as unknown as Sql;
    } else {
      const pg = postgres(url, { max: 3, idle_timeout: 20 });
      client = ((strings: TemplateStringsArray, ...values: unknown[]) =>
        pg(strings, ...(values as never[])).then((rows) => [...rows])) as Sql;
    }
  }
  return client;
}

export const dbConfigured = () => Boolean(process.env.DATABASE_URL);
