import { prisma } from "@/lib/db";
import { checkStorage } from "@/lib/storage";
import { interruptedRuns } from "@/lib/agent/worker-state";

const PROBE_TIMEOUT_MS = 3_000;
const STORAGE_CACHE_MS = 15_000;
// Longer than the slowest normal pickup: a 20-minute schedule plus 15 minutes of jitter.
const STALLED_AFTER_SECONDS = 60 * 60;

async function succeeds(probe: () => Promise<unknown>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      probe(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("probe timeout")), PROBE_TIMEOUT_MS);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export const databaseReachable = () => succeeds(() => prisma.$queryRaw`SELECT 1`);

let storage: { at: number; result: Promise<boolean> } | undefined;

/** Shared and briefly cached, so public readiness hits cannot be used to
 *  hammer the storage provider. */
export function storageReachable(now = Date.now()): Promise<boolean> {
  if (!storage || now - storage.at >= STORAGE_CACHE_MS) {
    storage = { at: now, result: succeeds(checkStorage) };
  }
  return storage.result;
}

/** Queue counts and ages only. No run, class or user identifiers. */
export async function workerHealth(now = new Date()) {
  const pending = { kind: "UNIT_BUILD", status: "PENDING" };
  const [queued, oldest, expiredLeases] = await Promise.all([
    prisma.agentRun.count({ where: pending }),
    // updatedAt, not createdAt: an explicit retry puts an old run back in the queue.
    prisma.agentRun.aggregate({ where: pending, _min: { updatedAt: true } }),
    prisma.agentRun.count({ where: { kind: "UNIT_BUILD", ...interruptedRuns(now) } }),
  ]);
  const since = oldest._min.updatedAt;
  const oldestQueuedSeconds = since
    ? Math.max(0, Math.floor((now.getTime() - since.getTime()) / 1000))
    : null;
  return {
    status: (oldestQueuedSeconds ?? 0) > STALLED_AFTER_SECONDS || expiredLeases > 0 ? "stalled" : "ok",
    hostedTrigger: process.env.UNIT_WORKER_HTTP_ENABLED === "true",
    queued,
    oldestQueuedSeconds,
    expiredLeases,
  };
}
