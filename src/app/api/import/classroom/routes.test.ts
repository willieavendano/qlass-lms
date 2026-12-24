import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  prisma: {
    classroomImportRun: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    class: { findMany: vi.fn(), findUnique: vi.fn() },
  },
  getClassroomClient: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireSession: mocks.requireSession }));
vi.mock("@/lib/db", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/google", async (original) => ({
  ...(await original<typeof import("@/lib/google")>()),
  getClassroomClient: mocks.getClassroomClient,
}));

import { GoogleNotConnectedError } from "@/lib/google";
import { resetRateLimits } from "@/lib/ratelimit";
import { importErrorResponse } from "./guard";
import { GET as listCourses } from "./route";
import { POST as importCourses } from "./import/route";
import { POST as preview } from "./preview/route";
import { GET as listRuns } from "./runs/route";
import { GET as readRun } from "./runs/[runId]/route";
import { POST as retryRun } from "./runs/[runId]/retry/route";

const post = (body: unknown) => new Request("http://test", { method: "POST", body: JSON.stringify(body) });
const params = { params: { runId: "run" } };
const routes: [string, () => Promise<Response>][] = [
  ["courses", () => listCourses()],
  ["preview", () => preview(post({ courseIds: ["c"] }))],
  ["import", () => importCourses(post({ courses: [{ courseId: "c", name: "C", token: "a".repeat(64) }] }))],
  ["runs", () => listRuns()],
  ["run", () => readRun(new Request("http://test"), params)],
  ["retry", () => retryRun(post({}), params)],
];

const signIn = (systemRole: string) => mocks.requireSession.mockResolvedValue({ user: { id: "me", systemRole } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CLASSROOM_DEMO_MODE", "false"); // CI turns demo mode on
  resetRateLimits();
  mocks.prisma.classroomImportRun.findMany.mockResolvedValue([]);
  mocks.prisma.classroomImportRun.findFirst.mockResolvedValue(null);
});

describe("import route access", () => {
  it.each(routes)("%s refuses signed-out and suspended users", async (_name, call) => {
    mocks.requireSession.mockResolvedValue(new Response(null, { status: 401 }));
    expect((await call()).status).toBe(401);
  });

  it.each(routes)("%s refuses students and guardians", async (_name, call) => {
    for (const role of ["STUDENT", "GUARDIAN"]) {
      signIn(role);
      expect((await call()).status).toBe(403);
    }
    expect(mocks.getClassroomClient).not.toHaveBeenCalled();
    expect(mocks.prisma.classroomImportRun.findFirst).not.toHaveBeenCalled();
  });

  it("reads and retries only the caller's own runs, admins included", async () => {
    for (const role of ["TEACHER", "ADMIN"]) {
      signIn(role);
      expect((await readRun(new Request("http://test"), params)).status).toBe(404);
      expect((await retryRun(post({}), params)).status).toBe(404);
    }
    for (const [query] of mocks.prisma.classroomImportRun.findFirst.mock.calls) {
      expect(query.where).toEqual({ id: "run", ownerId: "me" });
    }
    expect(mocks.getClassroomClient).not.toHaveBeenCalled();
  });
});

describe("import route input and errors", () => {
  beforeEach(() => signIn("TEACHER"));

  it("needs a preview token for every course and no repeats", async () => {
    const course = { courseId: "c", name: "C", token: "a".repeat(64) };
    for (const courses of [[], [{ ...course, token: "" }], [{ courseId: "c", name: "C" }], [course, course]]) {
      expect((await importCourses(post({ courses }))).status).toBe(400);
    }
    expect(mocks.prisma.classroomImportRun.create).not.toHaveBeenCalled();
  });

  it("asks to reconnect before writing anything", async () => {
    mocks.getClassroomClient.mockRejectedValue(new GoogleNotConnectedError("not_connected"));
    const res = await importCourses(post({ courses: [{ courseId: "c", name: "C", token: "a".repeat(64) }] }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ reason: "not_connected" });
    expect(mocks.prisma.classroomImportRun.create).not.toHaveBeenCalled();
  });

  it("never returns or logs an unexpected error's text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = importErrorResponse(new Error("Bearer ya29.secret"));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("ya29");
    expect(JSON.stringify(log.mock.calls)).not.toContain("ya29");
    log.mockRestore();
  });
});
