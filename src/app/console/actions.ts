"use server";

import { refresh } from "next/cache";
import { requireSession } from "@/lib/auth";
import { dispatchWorkflow } from "@/lib/github";
import { CHECK_ALL, operation } from "@/lib/operations";
import { runAndSave } from "@/lib/runner";
import type { CheckResult, Status } from "@/lib/types";

export type LineTag = Status | "info" | "error";

export interface OpResult {
  ok: boolean;
  ms: number;
  lines: { tag: LineTag; text: string }[];
  url: string | null;
}

function checkLines(results: CheckResult[], alerts: string[], onlyProblems: boolean): OpResult["lines"] {
  const components = results.filter((r) => !r.targetId.endsWith(".runner"));
  // A suite's own ".runner" row only matters when the suite itself failed.
  const shown = results.filter((r) => (!r.targetId.endsWith(".runner") || r.status !== "up") && (!onlyProblems || r.status !== "up"));
  const lines: OpResult["lines"] = shown.map((r) => ({
    tag: r.status,
    text: `${r.component.padEnd(28)} ${r.latencyMs != null ? `${r.latencyMs} ms`.padStart(9) : "".padStart(9)}  ${r.message}`,
  }));
  if (onlyProblems) {
    const up = components.filter((r) => r.status === "up").length;
    lines.unshift({ tag: "info", text: `${up} of ${components.length} components up${shown.length ? "; the rest:" : ""}` });
  }
  const discord = Boolean(process.env.DISCORD_WEBHOOK_URL);
  for (const a of alerts) {
    const [kind, target] = a.split(":");
    lines.push({ tag: "info", text: `alert "${kind}" for ${target}${discord ? ": sent to Discord" : " (not sent: DISCORD_WEBHOOK_URL is not set)"}` });
  }
  return lines;
}

/** Run one console command. The browser sends only an operation id; what it does is fixed server-side. */
export async function runOperation(id: string): Promise<OpResult> {
  await requireSession();
  const started = Date.now();
  const done = (r: Omit<OpResult, "ms">): OpResult => ({ ...r, ms: Date.now() - started });

  if (id === CHECK_ALL) {
    try {
      const { results, alerts } = await runAndSave();
      refresh();
      return done({ ok: !results.some((r) => r.status === "down"), lines: checkLines(results, alerts, true), url: null });
    } catch (e) {
      return done({ ok: false, lines: [{ tag: "error", text: `could not save: ${(e as Error).message}` }], url: null });
    }
  }

  const op = operation(id);
  if (!op) return done({ ok: false, lines: [{ tag: "error", text: "unknown operation" }], url: null });

  if (op.kind === "check") {
    try {
      const { results, alerts } = await runAndSave([op.suite]);
      refresh();
      return done({ ok: !results.some((r) => r.status === "down"), lines: checkLines(results, alerts, false), url: null });
    } catch (e) {
      return done({ ok: false, lines: [{ tag: "error", text: `could not save: ${(e as Error).message}` }], url: null });
    }
  }

  const r = await dispatchWorkflow(op.workflow, op.inputs, op.repo);
  const where = `${op.repo ? `${op.repo.split("/")[1]}/` : ""}${op.workflow}${op.inputs ? ` (${Object.entries(op.inputs).map(([k, v]) => `${k}=${v}`).join(", ")})` : ""}`;
  const next = op.repo
    ? "runs on GitHub in that repo, about 1 min; its logs show up in LogBase"
    : op.workflow.startsWith("seed-")
      ? "runs on GitHub, 1-10 min; results land in Activity on the ledger"
      : "runs on GitHub, usually under a minute; type runs to see it";
  return done({
    ok: r.ok,
    lines: r.ok ? [{ tag: "info", text: `${r.message}: ${where}` }, { tag: "info", text: next }] : [{ tag: "error", text: r.message }],
    url: r.url,
  });
}
