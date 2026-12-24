import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), count: vi.fn(), aggregate: vi.fn(), storage: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: { $queryRaw: mocks.query, agentRun: { count: mocks.count, aggregate: mocks.aggregate } },
}));
vi.mock("@/lib/storage", () => ({ checkStorage: mocks.storage }));

// A fresh module per test, because the storage verdict is cached in it.
async function get(authorization?: string) {
  const { GET } = await import("./route");
  const res = await GET(new Request("http://localhost/api/ready", {
    headers: authorization ? { authorization } : {},
  }));
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("CRON_SECRET", "secret");
  mocks.query.mockResolvedValue([]);
  mocks.storage.mockResolvedValue(undefined);
  mocks.count.mockResolvedValue(0);
  mocks.aggregate.mockResolvedValue({ _min: { updatedAt: null } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("tells the public only whether the app is ready", async () => {
  expect(await get()).toEqual({ status: 200, body: { ready: true } });
  expect(await get("Bearer wrong!")).toEqual({ status: 200, body: { ready: true } });
  vi.stubEnv("CRON_SECRET", "");
  expect(await get("Bearer ")).toEqual({ status: 200, body: { ready: true } });
  expect(mocks.count).not.toHaveBeenCalled();
});

it("fails on unreachable storage without provider details", async () => {
  mocks.storage.mockRejectedValue(new Error("bucket private-name denied"));
  expect(await get()).toEqual({ status: 503, body: { ready: false, error: "storage unreachable" } });
});

it("times out a hanging database and skips queue queries", async () => {
  vi.useFakeTimers();
  mocks.query.mockReturnValue(new Promise(() => {}));
  const pending = get("Bearer secret");
  await vi.advanceTimersByTimeAsync(3_000);
  const { status, body } = await pending;
  expect(status).toBe(503);
  expect(body.error).toBe("database unreachable");
  expect(body.checks).toEqual({ database: false, storage: true, worker: { status: "unknown" } });
  expect(mocks.count).not.toHaveBeenCalled();
});

it("reports a stalled queue to operators but keeps the app ready", async () => {
  mocks.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
  mocks.aggregate.mockResolvedValue({ _min: { updatedAt: new Date(Date.now() - 7_200_000) } });
  const { status, body } = await get("Bearer secret");
  expect(status).toBe(200);
  expect(body.ready).toBe(true);
  expect(body.checks.worker).toMatchObject({ status: "stalled", hostedTrigger: false, queued: 2, expiredLeases: 1 });
  expect(body.checks.worker.oldestQueuedSeconds).toBeGreaterThanOrEqual(7_200);
});

it("shares one storage probe between frequent callers", async () => {
  await Promise.all([get(), get(), get()]);
  expect(mocks.storage).toHaveBeenCalledOnce();
});
