import { beforeEach, describe, expect, it, vi } from "vitest";

const getServerSession = vi.hoisted(() => vi.fn());
const service = vi.hoisted(() => ({
  listPeople: vi.fn(),
  createPerson: vi.fn(),
  getPerson: vi.fn(),
  updatePerson: vi.fn(),
  changeStatus: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("next-auth", async (orig) => ({
  ...(await orig<typeof import("next-auth")>()),
  getServerSession,
}));
vi.mock("@/lib/records-service", async (orig) => ({
  ...(await orig<typeof import("@/lib/records-service")>()),
  ...service,
}));

import { GET as list, POST as create } from "@/app/api/admin/records/route";
import { GET as detail, PATCH as patch } from "@/app/api/admin/records/[id]/route";
import { POST as status } from "@/app/api/admin/records/[id]/status/route";
import { RecordError } from "@/lib/records-service";

const req = (method: string, body?: unknown, url = "http://test/api/admin/records") =>
  new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = { params: { id: "p1" } };
const as = (systemRole: string) =>
  getServerSession.mockResolvedValue({ user: { id: "u1", systemRole } });

beforeEach(() => vi.clearAllMocks());

describe("admin records routes", () => {
  it("401 without a session and 403 for non-admins on every handler", async () => {
    getServerSession.mockResolvedValue(null);
    expect((await list(req("GET"))).status).toBe(401);
    for (const role of ["TEACHER", "STUDENT", "GUARDIAN"]) {
      as(role);
      expect((await list(req("GET"))).status).toBe(403);
      expect((await create(req("POST", {}))).status).toBe(403);
      expect((await detail(req("GET"), params)).status).toBe(403);
      expect((await patch(req("PATCH", {}), params)).status).toBe(403);
      expect((await status(req("POST", {}), params)).status).toBe(403);
    }
    expect(Object.values(service).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("lists with parsed query defaults", async () => {
    as("ADMIN");
    service.listPeople.mockResolvedValue({ people: [], truncated: false });
    const res = await list(req("GET", undefined, "http://test/api/admin/records?q=riv&kind=staff"));
    expect(res.status).toBe(200);
    expect(service.listPeople).toHaveBeenCalledWith({ q: "riv", kind: "staff", state: "current" });
    expect((await list(req("GET", undefined, "http://test/api/admin/records?kind=bogus"))).status).toBe(400);
  });

  it("creates with the session actor, 400s on invalid input", async () => {
    as("ADMIN");
    service.createPerson.mockResolvedValue({ id: "p1" });
    const ok = await create(req("POST", { givenName: "A", familyName: "B", student: {} }));
    expect(ok.status).toBe(201);
    expect(service.createPerson.mock.calls[0][0]).toBe("u1");
    expect((await create(req("POST", { givenName: "A", familyName: "B" }))).status).toBe(400);
  });

  it("maps service errors to their status", async () => {
    as("ADMIN");
    service.getPerson.mockRejectedValue(new RecordError(404, "Record not found"));
    expect((await detail(req("GET"), params)).status).toBe(404);
    service.changeStatus.mockRejectedValue(new RecordError(409, "changed"));
    const res = await status(req("POST", { kind: "STAFF", status: "ON_LEAVE", effectiveOn: "2026-12-01" }), params);
    expect(res.status).toBe(409);
  });

  it("refuses to change an external ID", async () => {
    as("ADMIN");
    const res = await patch(req("PATCH", { student: { studentNumber: "S-2" } }), params);
    expect(res.status).toBe(400);
    expect(service.updatePerson).not.toHaveBeenCalled();
  });
});
