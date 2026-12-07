"use server";

import { refresh } from "next/cache";
import { requireSession } from "@/lib/auth";
import { runAndSave } from "@/lib/runner";

export async function runChecksNow(): Promise<void> {
  await requireSession();
  await runAndSave();
  refresh();
}
