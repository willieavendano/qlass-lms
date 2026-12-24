import { ClassRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireSession, prisma, service } = vi.hoisted(() => ({
  requireSession: vi.fn(),
  prisma: { classMembership: { findUnique: vi.fn() } },
  service: {
    loadGradebook: vi.fn(), createItem: vi.fn(), updateItem: vi.fn(), recordScore: vi.fn(),
    listHistory: vi.fn(), listPolicies: vi.fn(), savePolicy: vi.fn(),
  },
}));
vi.mock("@/lib/auth", () => ({ requireSession }));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/gradebook-service", async (original) => ({ ...(await original<object>()), ...service }));

import { GradebookError } from "@/lib/gradebook-service";
import { DEFAULT_POLICY } from "@/lib/grading-policy";
import { GET as grid } from "./route";
import { PATCH as editItem, POST as addItem } from "./items/route";
import { GET as policies, POST as savePolicy } from "./policy/route";
import { GET as history, POST as score } from "./scores/route";

const context = { params: { id: "c1" } };
const url = "http://localhost/api/classes/c1/gradebook/scores?itemId=i1&studentId=s1";
const get = () => new Request(url);
const send = (body: unknown) => new Request(url, { method: "POST", body: JSON.stringify(body) });
const { format: _format, ...rules } = DEFAULT_POLICY;
const target = { itemId: "i1", studentId: "s1" };
const calls: Record<string, () => Promise<Response>> = {
  grid: () => grid(get(), context),
  addItem: () => addItem(send({ title: "Paper test" }), context),
  editItem: () => editItem(send({ itemId: "i1", counts: false }), context),
  policies: () => policies(get(), context),
  savePolicy: () => savePolicy(send({ baseVersion: 0, rules }), context),
  history: () => history(get(), context),
  score: () => score(send({ ...target, action: "SCORE", points: 0, returned: true }), context),
};

beforeEach(() => {
  vi.clearAllMocks();
  requireSession.mockResolvedValue({ user: { id: "u1" } });
  prisma.classMembership.findUnique.mockResolvedValue({ role: ClassRole.TEACHER });
});

describe.each(Object.entries(calls))("gradebook route: %s", (_name, call) => {
  const untouched = () => Object.values(service).forEach((fn) => expect(fn).not.toHaveBeenCalled());

  it.each([
    ["student", { role: ClassRole.STUDENT }],
    ["guardian", { role: ClassRole.GUARDIAN }],
    ["unrelated teacher", null],
  ])("refuses a %s", async (_who, membership) => {
    prisma.classMembership.findUnique.mockResolvedValue(membership);
    expect((await call()).status).toBe(403);
    untouched();
  });

  it("refuses a missing or suspended session", async () => {
    requireSession.mockResolvedValue(new Response(null, { status: 401 }));
    expect((await call()).status).toBe(401);
    untouched();
  });

  it("serves a teacher of the class without caching", async () => {
    const res = await call();
    expect(res.ok).toBe(true);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("gradebook input", () => {
  it.each([
    ["empty points", { ...target, action: "SCORE", points: "", returned: true }],
    ["negative points", { ...target, action: "SCORE", points: -1, returned: true }],
    ["over-precise points", { ...target, action: "SCORE", points: 1.005, returned: true }],
    ["omitted points", { ...target, action: "SCORE", returned: true }],
    ["excusal without a reason", { ...target, action: "EXCUSE" }],
    ["two targets", { ...target, assignmentId: "a1", action: "SCORE", points: 1, returned: true }],
    ["no target", { studentId: "s1", action: "SCORE", points: 1, returned: true }],
    ["a forged author", { ...target, action: "SCORE", points: 1, returned: true, actorId: "x" }],
  ])("rejects %s", async (_name, body) => {
    expect((await score(send(body), context)).status).toBe(400);
    expect(service.recordScore).not.toHaveBeenCalled();
  });

  it("passes on the service's own status and hides unexpected errors", async () => {
    service.recordScore.mockRejectedValueOnce(new GradebookError(409, "Changed"));
    expect((await calls.score()).status).toBe(409);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    service.recordScore.mockRejectedValueOnce(new Error("points 3 of 4"));
    const res = await calls.score();
    expect(res.status).toBe(500);
    expect(JSON.stringify([await res.json(), log.mock.calls])).not.toContain("points 3");
    log.mockRestore();
  });
});
