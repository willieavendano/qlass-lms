import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ next: vi.fn(), database: vi.fn() }));
vi.mock("@/lib/agent/worker", () => ({ processNextUnitRun: mocks.next }));
vi.mock("@/lib/readiness", () => ({ databaseReachable: mocks.database }));

import { GET } from "./route";

const call = (authorization = "Bearer secret") =>
  GET(new Request("http://localhost/api/cron/unit-worker", { headers: { authorization } }));

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "secret");
  vi.stubEnv("UNIT_WORKER_HTTP_ENABLED", "true");
  mocks.database.mockResolvedValue(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("refuses callers without the exact cron secret", async () => {
  for (const header of ["", "secret", "Bearer wrong!", "Bearer secret2"]) {
    expect((await call(header)).status).toBe(403);
  }
  vi.stubEnv("CRON_SECRET", "");
  expect((await call("Bearer ")).status).toBe(503);
  expect(mocks.database).not.toHaveBeenCalled();
  expect(mocks.next).not.toHaveBeenCalled();
});

it("does nothing unless explicitly enabled", async () => {
  for (const flag of [undefined, "", "false", "1"]) {
    vi.stubEnv("UNIT_WORKER_HTTP_ENABLED", flag);
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ processed: 0, skipped: "disabled" });
  }
  expect(mocks.database).not.toHaveBeenCalled();
  expect(mocks.next).not.toHaveBeenCalled();
});

it("claims nothing and logs nothing when the database is unreachable", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.database.mockResolvedValue(false);
  const res = await call();
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ processed: 0, error: "database unreachable" });
  expect(mocks.next).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
});

it("drains the queue under one deadline inside the function limit", async () => {
  const start = Date.now();
  mocks.next.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await (await call()).json()).toEqual({ processed: 2 });
  const deadlines = mocks.next.mock.calls.map(([options]) => options.deadline);
  expect(new Set(deadlines).size).toBe(1);
  expect(deadlines[0] - start).toBeLessThanOrEqual(301_000);
});

it("hides queue errors from the response and the log", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.next.mockRejectedValue(new Error("postgres://user:pass@db.example.invalid"));
  const res = await call();
  expect(res.status).toBe(503);
  expect(JSON.stringify([await res.json(), log.mock.calls])).not.toContain("example.invalid");
});
