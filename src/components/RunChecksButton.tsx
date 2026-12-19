"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { runChecksNow } from "@/app/actions";

function Inner() {
  const { pending } = useFormStatus();
  const [seconds, setSeconds] = useState(0);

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
    <button
      type="submit"
      disabled={pending}
      aria-live="polite"
      className="h-8 border border-ink px-3 text-[13px] font-medium transition-colors hover:bg-ink hover:text-paper disabled:cursor-progress disabled:hover:bg-transparent disabled:hover:text-ink"
    >
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <span className="pulse-run inline-block h-[7px] w-[7px] bg-ink" aria-hidden />
          Checking <span className="num">{seconds}s</span>
        </span>
      ) : (
        "Run checks"
      )}
    </button>
  );
}

/** Runs every check now. Cold starts on free tiers can make this take up to a minute. */
export function RunChecksButton() {
  return (
    <form action={runChecksNow}>
      <Inner />
    </form>
  );
}
