import type { NextRequest } from "next/server";
import { runAndSave } from "@/lib/runner";
import { safeEqual } from "@/lib/session";

// Render/Fly cold starts can take most of a minute; checks run in parallel.
export const maxDuration = 120;

/**
 * Called every 45 minutes by .github/workflows/monitor.yml:
 *   curl -X POST -H "Authorization: Bearer $CRON_SECRET" $CC_URL/api/cron/check
 */
export async function POST(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  if (!expected || !safeEqual(auth, `Bearer ${expected}`)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const { runId, ms, counts, results, alerts } = await runAndSave();
  return Response.json({
    runId,
    ms,
    counts,
    alerts,
    down: results.filter((r) => r.status === "down").map((r) => ({ target: r.targetId, message: r.message })),
  });
}
