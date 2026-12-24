import { NextResponse } from "next/server";
import { processNextUnitRun } from "@/lib/agent/worker";
import { denyUnlessCron } from "@/lib/cron-auth";
import { databaseReachable } from "@/lib/readiness";

export const dynamic = "force-dynamic";
// 300 seconds is the ceiling on every Vercel plan. Next.js needs a literal here.
export const maxDuration = 300;

/** Scheduled equivalent of `npm run worker -- --once`, repeated while time
 *  allows. Leases make overlapping or duplicate deliveries safe. Off unless
 *  UNIT_WORKER_HTTP_ENABLED is "true". */
export async function GET(req: Request) {
  const deadline = Date.now() + maxDuration * 1000;
  const denied = denyUnlessCron(req);
  if (denied) return denied;
  if (process.env.UNIT_WORKER_HTTP_ENABLED !== "true") {
    return NextResponse.json({ processed: 0, skipped: "disabled" });
  }
  // Probe before claiming, so an outage never leaves a half-claimed run.
  if (!(await databaseReachable())) {
    return NextResponse.json({ processed: 0, error: "database unreachable" }, { status: 503 });
  }

  let processed = 0;
  try {
    while (await processNextUnitRun({ deadline })) processed += 1;
  } catch {
    // The interrupted run keeps its lease until it expires, then waits for its teacher.
    console.error("[unit-worker] Could not process the queue");
    return NextResponse.json({ processed, error: "queue unavailable" }, { status: 503 });
  }
  return NextResponse.json({ processed });
}
