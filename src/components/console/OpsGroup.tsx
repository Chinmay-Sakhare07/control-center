"use client";

import { useActionState, useEffect, useState } from "react";
import { fireOperation, type Log } from "@/app/console/actions";
import { Tag } from "./Tag";

export interface OpView {
  id: string;
  label: string;
  does: string;
  writes?: boolean;
  /** Why the operation can't run here, if it can't. */
  blocked?: string;
}

const ARM_MS = 5_000;

/**
 * One project's commands and their output. Commands in a group run one at a time; a command that
 * writes to a live app needs a second press within five seconds.
 */
export function OpsGroup({ ops, cwd }: { ops: OpView[]; cwd: string }) {
  const [log, action, pending] = useActionState(fireOperation, [] as Log);
  const [running, setRunning] = useState<OpView | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), ARM_MS);
    return () => clearTimeout(t);
  }, [armed]);

  useEffect(() => {
    if (!pending) return;
    const started = Date.now();
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => {
      clearInterval(id);
      setSeconds(0);
    };
  }, [pending]);

  return (
    <div>
      <form action={action}>
        <ul>
          {ops.map((o) => {
            const isArmed = armed === o.id;
            const isRunning = pending && running?.id === o.id;
            return (
              <li key={o.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 border-b border-dashed border-crt-rule py-1.5 sm:grid-cols-[150px_minmax(0,1fr)_auto]">
                <span className="whitespace-nowrap text-crt-hi">
                  <span className="text-crt-dim">$ </span>
                  {o.label}
                </span>
                <span className="col-span-2 row-start-2 text-[12px] text-crt-dim sm:col-span-1 sm:row-start-auto">
                  {o.does}
                  {o.writes && <span className="text-crt-amber"> · writes to the live app</span>}
                  {o.blocked && <span className="text-crt-amber"> · {o.blocked}</span>}
                </span>
                <button
                  type="submit"
                  name="op"
                  value={o.id}
                  disabled={pending || Boolean(o.blocked)}
                  aria-label={`${isArmed ? "Confirm" : "Run"} ${o.label}`}
                  onClick={(e) => {
                    if (o.writes && !isArmed) {
                      e.preventDefault();
                      setArmed(o.id);
                      return;
                    }
                    setArmed(null);
                    setRunning(o);
                  }}
                  className={`col-start-2 row-start-1 min-w-[112px] border px-2 py-0.5 text-right whitespace-pre transition-colors sm:col-start-3 ${
                    isArmed
                      ? "border-crt-amber bg-crt-amber text-crt-bg"
                      : "border-crt-rule text-crt hover:border-crt hover:bg-crt hover:text-crt-bg"
                  } disabled:cursor-not-allowed disabled:border-crt-rule disabled:bg-transparent disabled:text-crt-dim disabled:hover:text-crt-dim ${
                    isRunning ? "disabled:cursor-progress disabled:text-crt-hi" : ""
                  }`}
                >
                  {isRunning ? `[ ${String(seconds).padStart(3)}s ]` : isArmed ? "[ confirm ]" : "[ run ]"}
                </button>
              </li>
            );
          })}
        </ul>
      </form>

      {(pending || log.length > 0) && (
        <div className="mt-3 border-l border-crt-rule pl-3 text-[12px]" aria-live="polite">
          {pending && running && (
            <div className="text-crt-hi">
              <span className="text-crt-dim">{cwd}$ </span>
              {running.label}
              <span className="text-crt-dim"> · running {seconds}s</span>
              <span className="cursor" aria-hidden />
            </div>
          )}
          {log.map((e, i) => (
            <div key={`${e.at}-${i}`} className={i > 0 || pending ? "mt-2 opacity-60" : ""}>
              <div className="text-crt-hi">
                <span className="text-crt-dim">{cwd}$ </span>
                {e.op}
                <span className="text-crt-dim">
                  {" "}
                  · {new Date(e.at).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })} ET · {(e.ms / 1000).toFixed(1)}s
                </span>
              </div>
              {e.lines.map((l, j) => (
                <div key={j} className="flex gap-2">
                  <Tag tag={l.tag} />
                  <span className="min-w-0 break-words whitespace-pre-wrap">{l.text}</span>
                </div>
              ))}
              {e.url && (
                <div className="pl-[calc(8ch+0.5rem)]">
                  <a href={e.url} target="_blank" rel="noreferrer" className="crt-link">
                    open on GitHub ↗
                  </a>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
