"use server";

import { refresh } from "next/cache";
import { requireSession } from "@/lib/auth";
import { dispatchWorkflow } from "@/lib/github";
import { operation } from "@/lib/operations";
import { runAndSave } from "@/lib/runner";
import type { Status } from "@/lib/types";

export type LineTag = Status | "info" | "error";

export interface Entry {
  op: string; // the command as typed, e.g. "seed --dry-run"
  at: number;
  ms: number;
  ok: boolean;
  lines: { tag: LineTag; text: string }[];
  url: string | null;
}

/** A group's console log, newest first. */
export type Log = Entry[];

const KEEP = 4;

/** Fire one operation from the console. The form sends only an operation id; everything else is fixed server-side. */
export async function fireOperation(prev: Log, form: FormData): Promise<Log> {
  await requireSession();
  const started = Date.now();
  const op = operation(String(form.get("op") ?? ""));
  const push = (e: Omit<Entry, "at" | "ms">) => [{ ...e, at: started, ms: Date.now() - started }, ...prev].slice(0, KEEP);

  if (!op) return push({ op: "?", ok: false, lines: [{ tag: "error", text: "Unknown operation" }], url: null });

  if (op.kind === "check") {
    try {
      const { results, alerts } = await runAndSave([op.suite]);
      const lines: Entry["lines"] = results
        // The suite's own ".runner" row only matters when the suite itself failed.
        .filter((r) => !r.targetId.endsWith(".runner") || r.status !== "up")
        .map((r) => ({
          tag: r.status,
          text: `${r.component.padEnd(28)} ${r.latencyMs != null ? `${r.latencyMs} ms`.padStart(8) : "".padStart(8)}  ${r.message}`,
        }));
      const discord = Boolean(process.env.DISCORD_WEBHOOK_URL);
      for (const a of alerts) {
        const [kind, target] = a.split(":");
        lines.push({ tag: "info", text: `Alert "${kind}" for ${target}${discord ? ", sent to Discord" : " (not sent: DISCORD_WEBHOOK_URL is not set)"}` });
      }
      refresh();
      return push({ op: op.label, ok: !results.some((r) => r.status === "down"), lines, url: null });
    } catch (e) {
      return push({ op: op.label, ok: false, lines: [{ tag: "error", text: `Could not save: ${(e as Error).message}` }], url: null });
    }
  }

  const r = await dispatchWorkflow(op.workflow, op.inputs, op.repo);
  return push({
    op: op.label,
    ok: r.ok,
    lines: [
      { tag: r.ok ? "info" : "error", text: r.ok ? `${r.message}: ${op.repo ? `${op.repo.split("/")[1]}/` : ""}${op.workflow}${op.inputs ? ` (${Object.entries(op.inputs).map(([k, v]) => `${k}=${v}`).join(", ")})` : ""}` : r.message },
      ...(r.ok
        ? [
            {
              tag: "info" as const,
              text: op.repo
                ? "Runs on GitHub's servers in that repo, about 1 min. Its logs show up in LogBase and in Log freshness above."
                : op.workflow.startsWith("seed-")
                  ? "Runs on GitHub's servers and takes 1-10 min. Results land in Seed runs on the ledger."
                  : "Runs on GitHub's servers, usually under a minute. The run line above shows the result.",
            },
          ]
        : []),
    ],
    url: r.url,
  });
}
