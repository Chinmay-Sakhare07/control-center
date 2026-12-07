"use client";

import { useFormStatus } from "react-dom";
import { runChecksNow } from "@/app/actions";

function Inner() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-sm font-medium text-ink hover:border-ink-3 disabled:opacity-60"
    >
      {pending ? "Checking… (cold starts take up to a minute)" : "Run checks now"}
    </button>
  );
}

export function RunChecksButton() {
  return (
    <form action={runChecksNow}>
      <Inner />
    </form>
  );
}
