import { NextResponse } from "next/server";
import { hasCronSecret } from "@/lib/cron-auth";
import { databaseReachable, storageReachable, workerHealth } from "@/lib/readiness";

// Readiness probe: unlike /api/health (liveness), this verifies the app can
// actually reach its database and file storage. Use it for dashboards/alerts,
// not as the deploy healthcheck (which should stay DB-free so deploys aren't
// blocked by a transient DB blip).
//
// Anyone may read the verdict. Queue details need the CRON_SECRET bearer token.
// A stalled worker never makes the web app unready: saved work stays usable.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const [database, storage] = await Promise.all([databaseReachable(), storageReachable()]);
  const ready = database && storage;
  const error = !database ? "database unreachable" : !storage ? "storage unreachable" : undefined;
  const status = ready ? 200 : 503;
  if (!hasCronSecret(req)) return NextResponse.json({ ready, error }, { status });

  const worker = database ? await workerHealth().catch(() => null) : null;
  return NextResponse.json(
    { ready, error, checks: { database, storage, worker: worker ?? { status: "unknown" } } },
    { status }
  );
}
