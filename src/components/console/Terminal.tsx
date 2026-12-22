"use client";

import { useRouter } from "next/navigation";
import { Fragment, startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { runOperation, type OpResult } from "@/app/console/actions";
import type { LatestRun } from "@/lib/github";
import type { LatestRow } from "@/lib/queries";
import { Tag } from "./Tag";

/*
 * A terminal, not a page of buttons: a prompt you type at, scrollback, history (↑ ↓), Tab
 * completion, Ctrl+L, Ctrl+C. Every command printed in the output is also clickable, so it works
 * on a phone. Commands that write to a live app ask "Proceed? [y/N]" first.
 */

export interface TermOp {
  id: string;
  cmd: string; // "seed medinexus --dry-run"
  group: string;
  does: string;
  writes?: boolean;
  blocked?: string;
}

export interface TermGroup {
  id: string;
  name: string;
  stack: string;
  url: string | null;
}

interface Props {
  rows: LatestRow[];
  runs: LatestRun[];
  groups: TermGroup[];
  ops: TermOp[];
  dispatch: boolean;
  alerts: boolean;
  lastRunAt: string | null;
  now: number;
  manual: ReactNode;
}

interface Block {
  id: number;
  cmd: string | null; // echoed after the prompt; null for output with no command (the banner)
  ask?: boolean; // echo after "Proceed? [y/N]" instead of the shell prompt
  out: ReactNode;
  running?: { started: number; label: string };
}

const PROMPT_USER = "ops";
const PROMPT_HOST = "command-center";
const KIND_ORDER = ["frontend", "api", "database", "storage", "freshness", "tls", "ci"];
const BUILTINS = ["help", "status", "check", "seed", "wake", "monitor", "runs", "man", "open", "history", "clear", "ledger", "logout"];
const SPIN = ["|", "/", "-", "\\"];

const tz = "America/New_York";
const hhmm = (t: number) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
const day = (t: number) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "2-digit", month: "short", year: "2-digit" }).format(t).replace(/ /g, "-");

/** "<1m", "25m", "3h", "2d": terminal-width ages. */
function age(t: string | null, now: number): string {
  if (!t) return "never";
  const m = Math.max(0, Math.round((now - Date.parse(t)) / 60_000));
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

// ─── Output pieces ────────────────────────────────────────────────────────────

/** A command in the output that runs when clicked. */
function Cmd({ cmd, run, className = "" }: { cmd: string; run: (c: string) => void; className?: string }) {
  return (
    <button type="button" className={`term-cmd ${className}`} onClick={() => run(cmd)}>
      {cmd}
    </button>
  );
}

function Dim({ children }: { children: ReactNode }) {
  return <span className="text-crt-dim">{children}</span>;
}

function StatusOut({ rows, groups, ops, now, only, run }: { rows: LatestRow[]; groups: TermGroup[]; ops: TermOp[]; now: number; only?: string; run: (c: string) => void }) {
  const shown = groups.filter((g) => !only || g.id === only);
  return (
    <div className="space-y-3">
      {shown.map((g) => {
        const list = rows
          .filter((r) => r.project === g.id && (g.id !== "infra" || !r.target_id.endsWith(".runner") || r.status !== "up"))
          .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
        const services = list.filter((r) => r.kind !== "ci");
        const up = services.filter((r) => r.status === "up").length;
        const cmds = ops.filter((o) => o.group === g.id);
        return (
          <div key={g.id}>
            <div className="flex flex-wrap gap-x-3">
              <span className="font-bold text-crt-hi">{g.name}</span>
              <Dim>{g.stack.toLowerCase()}</Dim>
              <span className="ml-auto">
                {services.length > 0 && <span className={up === services.length ? "" : "text-crt-amber"}>{up}/{services.length} up</span>}
                {list.length > 0 && <Dim> · {age(list.map((r) => r.checked_at).sort().at(-1) ?? null, now)} ago</Dim>}
              </span>
            </div>
            {list.length === 0 && <Dim>no results yet</Dim>}
            {list.map((r) => (
              <div key={r.target_id} className="grid grid-cols-[8ch_minmax(0,1fr)] gap-x-[1ch] sm:grid-cols-[8ch_27ch_8ch_minmax(0,1fr)]">
                <Tag tag={r.status} />
                <span className="truncate">{r.kind === "ci" ? "GitHub Actions" : r.component}</span>
                <span className="hidden text-right text-crt-dim sm:block">{r.latency_ms != null && r.kind !== "ci" ? `${r.latency_ms}ms` : ""}</span>
                <span className={`col-start-2 truncate sm:col-start-auto ${r.status === "up" ? "text-crt-dim" : ""}`} title={r.message}>
                  {r.message}
                </span>
              </div>
            ))}
            {cmds.length > 0 && (
              <div className="pl-[9ch] text-crt-dim">
                <span aria-hidden>└ </span>
                {cmds.map((o, i) => (
                  <Fragment key={o.id}>
                    {i > 0 && <span aria-hidden className="whitespace-pre">{"  "}</span>}
                    <Cmd cmd={o.cmd} run={run} />
                  </Fragment>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RunsOut({ runs, now }: { runs: LatestRun[]; now: number }) {
  return (
    <div>
      {runs.map((r) => {
        const off = r.state && r.state !== "active";
        const tag = off ? "degraded" : !r.status || r.error ? "unknown" : r.status !== "completed" ? "info" : r.conclusion === "success" ? "up" : r.conclusion === "failure" || r.conclusion === "timed_out" ? "down" : "unknown";
        const what = r.error
          ? `could not read: ${r.error}`
          : !r.status
            ? "never run"
            : r.status !== "completed"
              ? `${r.status.replace("_", " ")} now`
              : `${r.conclusion} · ${r.event === "schedule" ? "scheduled" : r.event === "workflow_dispatch" ? "manual" : r.event} · ${age(r.at, now)} ago`;
        return (
          <div key={r.key} className="grid grid-cols-[8ch_minmax(0,1fr)] gap-x-[1ch] sm:grid-cols-[8ch_38ch_minmax(0,1fr)]">
            <Tag tag={tag} />
            <span className="truncate">
              {r.key.startsWith(":") ? "" : `${r.repo?.split("/")[1]}/`}
              {r.file}
            </span>
            <span className="col-start-2 text-crt-dim sm:col-start-auto">
              {what}
              {off && <span className="text-crt-amber"> · {r.state === "disabled_inactivity" ? "switched off by GitHub (60 days without commits)" : r.state}</span>}
              {r.url && (
                <>
                  {"  "}
                  <a href={r.url} target="_blank" rel="noreferrer" className="term-link">
                    log
                  </a>
                </>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function HelpOut({ ops, groups, run }: { ops: TermOp[]; groups: TermGroup[]; run: (c: string) => void }) {
  const rows: [string, string][] = [
    ["status [project]", "components and their last result"],
    ["check <target>", "run checks now: a project, tls, ci, or all"],
    ["seed <project> [--dry-run]", "start that project's seed workflow on GitHub"],
    ["wake duologue", "wake the Streamlit app"],
    ["monitor", "run the scheduled monitor now"],
    ["runs", "latest run of every workflow"],
    ["man", "how the whole system works"],
    ["open <project>", "open the project's site"],
    ["history · clear · ledger · logout", ""],
  ];
  return (
    <div>
      {rows.map(([c, d]) => (
        <div key={c} className="grid gap-x-[2ch] sm:grid-cols-[34ch_minmax(0,1fr)]">
          <span className="text-crt-hi">{c}</span>
          <Dim>{d}</Dim>
        </div>
      ))}
      <div className="mt-3 text-crt-dim">every command, by project (click to run):</div>
      {groups.map((g) => {
        const cmds = ops.filter((o) => o.group === g.id);
        if (!cmds.length) return null;
        return (
          <div key={g.id} className="grid gap-x-[2ch] sm:grid-cols-[16ch_minmax(0,1fr)]">
            <Dim>{g.id}</Dim>
            <span>
              {cmds.map((o, i) => (
                <Fragment key={o.id}>
                  {i > 0 && <span aria-hidden className="whitespace-pre">{"  "}</span>}
                  <Cmd cmd={o.cmd} run={run} className={o.writes ? "term-cmd-write" : ""} />
                </Fragment>
              ))}
            </span>
          </div>
        );
      })}
      <div className="mt-3 text-crt-dim">
        Tab completes · ↑ ↓ history · Ctrl+L clears · <span className="text-crt-amber">amber</span> commands write to a live app and ask first
      </div>
    </div>
  );
}

function ResultOut({ r }: { r: OpResult }) {
  return (
    <div>
      {r.lines.map((l, i) => (
        <div key={i} className="grid grid-cols-[8ch_minmax(0,1fr)] gap-x-[1ch]">
          <Tag tag={l.tag} />
          <span className="break-words whitespace-pre-wrap">{l.text}</span>
        </div>
      ))}
      <div className="text-crt-dim">
        {r.url && (
          <>
            <a href={r.url} target="_blank" rel="noreferrer" className="term-link">
              open on GitHub
            </a>
            {" · "}
          </>
        )}
        {(r.ms / 1000).toFixed(1)}s
      </div>
    </div>
  );
}

function Err({ children }: { children: ReactNode }) {
  return <div className="text-crt-red">{children}</div>;
}

// ─── The terminal ─────────────────────────────────────────────────────────────

export function Terminal(props: Props) {
  const { rows, runs, groups, ops, dispatch, alerts, now, manual } = props;
  const router = useRouter();
  const nextId = useRef(1);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const logout = useRef<HTMLFormElement>(null);

  const [value, setValue] = useState("");
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  // History survives reloads. It's only printed after a command, so the server's empty list is fine.
  const [history, setHistory] = useState<string[]>(() => {
    try {
      return typeof window === "undefined" ? [] : JSON.parse(localStorage.getItem("cc-history") ?? "[]");
    } catch {
      return [];
    }
  });
  const [hIndex, setHIndex] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<TermOp | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [clock, setClock] = useState(now);

  // Output printed earlier holds this, not exec itself, so a click always runs the current exec.
  const execRef = useRef<(c: string) => void>(() => {});
  const run = useCallback((c: string) => execRef.current(c), []);
  // Phones: don't raise the keyboard on every tap; the prompt line is the place to type.
  const focusInput = () => {
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
  };

  const [blocks, setBlocks] = useState<Block[]>(() => [
    {
      id: 0,
      cmd: null,
      out: (
        <div className="text-crt-dim">
          <div>
            command-center · {groups.length - 1} projects · {rows.filter((r) => r.kind !== "ci" && r.project !== "infra").length} components · checked every 45 min
          </div>
          <div>
            type <Cmd cmd="help" run={run} /> for commands, or click any command below
          </div>
        </div>
      ),
    },
    { id: -1, cmd: "status", out: <StatusOut rows={rows} groups={groups} ops={ops} now={now} run={run} /> },
  ]);

  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 30_000);
    focusInput();
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (busy === null) return;
    const started = Date.now();
    const id = setInterval(() => {
      setTick((t) => t + 1);
      setElapsed(Math.floor((Date.now() - started) / 1000));
    }, 120);
    return () => {
      clearInterval(id);
      setElapsed(0);
    };
  }, [busy]);

  useEffect(() => {
    if (busy === null) focusInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [blocks, busy, confirm]);

  const print = (cmd: string | null, out: ReactNode, extra?: Partial<Block>) => {
    const id = nextId.current++;
    setBlocks((b) => [...b, { id, cmd, out, ...extra }]);
    return id;
  };

  const remember = (c: string) => {
    setHistory((h) => {
      const next = [...h.filter((x) => x !== c), c].slice(-50);
      try {
        localStorage.setItem("cc-history", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  function start(op: TermOp, echo: string, ask = false) {
    if (op.blocked) {
      print(echo, <Err>{op.cmd}: {op.blocked}</Err>);
      return;
    }
    const id = print(echo, null, { ask, running: { started: Date.now(), label: op.cmd } });
    setBusy(id);
    startTransition(async () => {
      let out: ReactNode;
      try {
        out = <ResultOut r={await runOperation(op.id)} />;
      } catch (e) {
        out = <Err>{op.cmd}: {(e as Error).message || "the server did not answer"}</Err>;
      }
      setBlocks((b) => b.map((x) => (x.id === id ? { ...x, out, running: undefined } : x)));
      setBusy(null);
    });
  }

  function exec(raw: string) {
    if (busy !== null) return;
    const line = raw.trim().replace(/\s+/g, " ");
    setValue("");
    setCaret(0);
    setHIndex(null);
    focusInput();

    if (confirm) {
      const op = confirm;
      setConfirm(null);
      if (/^y(es)?$/i.test(line)) start(op, line, true);
      else print(line, <Dim>aborted</Dim>, { ask: true });
      return;
    }

    if (!line) {
      print("", null);
      return;
    }
    remember(line);
    const [name, ...args] = line.split(" ");
    const arg = args.find((a) => !a.startsWith("-"));
    const byCmd = ops.find((o) => o.cmd === line);
    const groupIds = groups.map((g) => g.id);

    if (byCmd) {
      if (byCmd.writes) {
        print(
          line,
          <div>
            <div className="text-crt-amber">{byCmd.cmd} writes to the live app: {byCmd.does.charAt(0).toLowerCase() + byCmd.does.slice(1)}.</div>
          </div>,
        );
        setConfirm(byCmd);
      } else start(byCmd, line);
      return;
    }

    switch (name) {
      case "help":
      case "?":
        print(line, <HelpOut ops={ops} groups={groups} run={run} />);
        return;
      case "status":
      case "ls":
        if (arg && !groupIds.includes(arg)) print(line, <Err>status: no project {arg}. Try: {groupIds.join(", ")}</Err>);
        else print(line, <StatusOut rows={rows} groups={groups} ops={ops} now={Date.now()} only={arg} run={run} />);
        return;
      case "check":
      case "seed":
      case "wake": {
        const valid = ops.filter((o) => o.cmd.startsWith(`${name} `));
        print(
          line,
          <Err>
            {name}: {arg ? `nothing called ${arg}` : "which one?"}. Try: {valid.map((o) => o.cmd.split(" ").slice(1).join(" ")).join(", ")}
          </Err>,
        );
        return;
      }
      case "runs":
        print(line, <RunsOut runs={runs} now={Date.now()} />);
        return;
      case "man":
        print(line, manual);
        return;
      case "open": {
        const g = groups.find((x) => x.id === arg);
        if (!g?.url) print(line, <Err>open: which project? Try: {groups.filter((x) => x.url).map((x) => x.id).join(", ")}</Err>);
        else {
          window.open(g.url, "_blank", "noopener");
          print(line, <Dim>opened {g.url}</Dim>);
        }
        return;
      }
      case "history":
        print(
          line,
          <div>
            {history.map((h, i) => (
              <div key={i}>
                <Dim>{String(i + 1).padStart(4)} </Dim>
                <Cmd cmd={h} run={run} />
              </div>
            ))}
          </div>,
        );
        return;
      case "clear":
      case "cls":
        setBlocks([]);
        return;
      case "ledger":
      case "cd":
        print(line, <Dim>opening the ledger…</Dim>);
        router.push("/");
        return;
      case "logout":
      case "exit":
        print(line, <Dim>signing out…</Dim>);
        logout.current?.requestSubmit();
        return;
      default:
        print(line, <Err>command not found: {name}. Type help.</Err>);
    }
  }

  useLayoutEffect(() => {
    execRef.current = exec;
  });

  // Tab completion over every full command plus the built-ins.
  const candidates = [
    ...BUILTINS,
    ...ops.map((o) => o.cmd),
    ...groups.map((g) => `status ${g.id}`),
    ...groups.filter((g) => g.url).map((g) => `open ${g.id}`),
  ];

  function complete() {
    const v = value.replace(/^\s+/, "");
    const hits = [...new Set(candidates.filter((c) => c.startsWith(v)))];
    if (hits.length === 0) return;
    if (hits.length === 1) {
      const next = hits[0] + " ";
      setValue(next);
      setCaret(next.length);
      return;
    }
    let prefix = hits[0];
    for (const h of hits) while (!h.startsWith(prefix)) prefix = prefix.slice(0, -1);
    if (prefix.length > v.length) {
      setValue(prefix);
      setCaret(prefix.length);
    } else {
      print(v, <div className="text-crt-dim">{hits.join("   ")}</div>);
      setValue(v);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Tab") {
      e.preventDefault();
      complete();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      if (!history.length) return;
      const i = e.key === "ArrowUp" ? (hIndex === null ? history.length - 1 : Math.max(0, hIndex - 1)) : hIndex === null ? null : hIndex + 1 >= history.length ? null : hIndex + 1;
      setHIndex(i);
      const v = i === null ? "" : history[i];
      setValue(v);
      setCaret(v.length);
    } else if (e.ctrlKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      setBlocks([]);
    } else if (e.ctrlKey && e.key.toLowerCase() === "c" && !window.getSelection()?.toString()) {
      e.preventDefault();
      print(`${value}^C`, null);
      setValue("");
      setCaret(0);
      setConfirm(null);
    }
  }

  const syncCaret = () => setCaret(input.current?.selectionStart ?? value.length);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    exec(value);
  };

  const prompt = (
    <span className="select-none">
      <span className="font-bold">{PROMPT_USER}@{PROMPT_HOST}</span>
      <Dim>:</Dim>
      <span className="text-crt-hi">~</span>
      <Dim>$ </Dim>
    </span>
  );

  return (
    <div className="flex h-dvh flex-col">
      <div
        ref={scroller}
        className="term-scroll min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-6 sm:px-5"
        onMouseUp={() => {
          if (!window.getSelection()?.toString()) focusInput();
        }}
      >
        {blocks.map((b) => (
          <div key={b.id} className="mb-3 last:mb-0">
            {b.cmd !== null && (
              <div className="break-all">
                {b.ask ? <span className="text-crt-amber">Proceed? [y/N] </span> : prompt}
                <span className="text-crt-hi">{b.cmd}</span>
              </div>
            )}
            {b.running ? (
              <div>
                <span className="text-crt-hi">{SPIN[tick % SPIN.length]}</span> <Dim>running {b.running.label} · {elapsed}s</Dim>
              </div>
            ) : (
              b.out
            )}
          </div>
        ))}

        {busy === null && (
          <form onSubmit={onSubmit} className="relative break-all">
            {confirm ? <span className="text-crt-amber">Proceed? [y/N] </span> : prompt}
            <span className="text-crt-hi whitespace-pre-wrap">{value.slice(0, caret)}</span>
            <span className={focused ? "term-cursor" : "term-cursor-idle"}>{value[caret] ?? " "}</span>
            <span className="text-crt-hi whitespace-pre-wrap">{value.slice(caret + 1)}</span>
            <input
              ref={input}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setCaret(e.target.selectionStart ?? e.target.value.length);
              }}
              onKeyDown={onKeyDown}
              onKeyUp={syncCaret}
              onSelect={syncCaret}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              aria-label={confirm ? "Proceed? y or n" : "Command"}
              className="absolute inset-0 h-full w-full cursor-text opacity-0"
            />
          </form>
        )}
      </div>

      <form ref={logout} action="/api/logout" method="post" hidden />

      {/* tmux-style status line */}
      <div className="flex h-[22px] shrink-0 items-stretch overflow-hidden bg-crt text-crt-bg">
        <span className="px-[1ch] font-bold">[cc]</span>
        <span className="bg-crt-bg/15 px-[1ch]">0:console*</span>
        <button type="button" className="px-[1ch] hover:bg-crt-bg hover:text-crt" onClick={() => router.push("/")}>
          1:ledger
        </button>
        <button type="button" className="px-[1ch] hover:bg-crt-bg hover:text-crt" onClick={() => exec("man")}>
          2:man
        </button>
        <span className="ml-auto hidden px-[1ch] sm:inline">
          alerts:{alerts ? "on" : "off"} gh:{dispatch ? "on" : "off"}
        </span>
        <span className="px-[1ch]" suppressHydrationWarning>
          {hhmm(clock)} ET {day(clock)}
        </span>
        <button type="button" className="px-[1ch] hover:bg-crt-bg hover:text-crt" onClick={() => exec("logout")}>
          detach
        </button>
      </div>
    </div>
  );
}
