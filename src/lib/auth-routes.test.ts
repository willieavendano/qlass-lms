import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  accountChange: { create: vi.fn() },
  class: { count: vi.fn() },
  user: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
}));
const getServerSession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("next-auth", async (orig) => ({
  ...(await orig<typeof import("next-auth")>()),
  getServerSession,
}));
vi.mock("bcryptjs", () => ({
  default: { hash: vi.fn(async () => "hashed"), compare: vi.fn() },
}));
vi.mock("@/lib/ratelimit", () => ({
  rateLimit: () => ({ ok: true }),
  clientIp: () => "127.0.0.1",
  tooManyRequests: () => new Response(null, { status: 429 }),
}));

import { POST as register } from "@/app/api/auth/register/route";
import { PATCH as patchUser } from "@/app/api/admin/users/[id]/route";
import { GET as listUsers } from "@/app/api/admin/users/route";
import { ADMIN_USER_SELECT } from "@/lib/permissions";

const json = (body: unknown) =>
  new Request("http://test/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const asAdmin = () =>
  getServerSession.mockResolvedValue({
    user: { id: "admin1", systemRole: "ADMIN" },
  });

beforeEach(() => vi.clearAllMocks());

describe("POST /api/auth/register", () => {
  it("always creates a STUDENT, even when TEACHER is requested", async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue({
      id: "u1",
      email: "t@x.com",
      name: "T",
      systemRole: "STUDENT",
    });
    for (const role of ["TEACHER", "ADMIN"]) {
      const res = await register(
        json({ name: "T", email: "T@x.com", password: "password1", role })
      );
      expect(res.status).toBe(201);
    }
    for (const call of db.user.create.mock.calls) {
      expect(call[0].data.systemRole).toBe("STUDENT");
      expect(call[0].data.email).toBe("t@x.com");
      expect(call[0].select).not.toHaveProperty("passwordHash");
    }
  });

  it("rejects an invalid body", async () => {
    const res = await register(json({ email: "nope" }));
    expect(res.status).toBe(400);
  });
});

describe("GET /api/admin/users", () => {
  it("401s without a session instead of throwing", async () => {
    getServerSession.mockResolvedValue(null);
    expect((await listUsers()).status).toBe(401);
  });

  it("403s for teachers", async () => {
    getServerSession.mockResolvedValue({
      user: { id: "t1", systemRole: "TEACHER" },
    });
    expect((await listUsers()).status).toBe(403);
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it("selects only safe fields", async () => {
    asAdmin();
    db.user.findMany.mockResolvedValue([]);
    expect((await listUsers()).status).toBe(200);
    expect(db.user.findMany.mock.calls[0][0].select).toBe(ADMIN_USER_SELECT);
  });
});

describe("PATCH /api/admin/users/[id]", () => {
  const patch = (id: string, body: unknown) =>
    patchUser(
      new Request("http://test", { method: "PATCH", body: JSON.stringify(body) }),
      { params: { id } }
    );

  it("403s for non-admins", async () => {
    getServerSession.mockResolvedValue({
      user: { id: "s1", systemRole: "STUDENT" },
    });
    const res = await patch("s1", { systemRole: "ADMIN" });
    expect(res.status).toBe(403);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("rejects unknown fields and bad roles", async () => {
    asAdmin();
    expect((await patch("u1", { passwordHash: "x" })).status).toBe(400);
    expect((await patch("u1", { systemRole: "ROOT" })).status).toBe(400);
    expect((await patch("u1", {})).status).toBe(400);
    expect((await patch("u1", { suspended: "yes" })).status).toBe(400);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("refuses self-suspension and self-demotion", async () => {
    asAdmin();
    expect((await patch("admin1", { suspended: true })).status).toBe(400);
    expect((await patch("admin1", { systemRole: "STUDENT" })).status).toBe(400);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("404s for unknown users", async () => {
    asAdmin();
    db.user.findUnique.mockResolvedValueOnce({ systemRole: "ADMIN", suspended: false }).mockResolvedValue(null);
    expect((await patch("missing", { suspended: true })).status).toBe(404);
  });

  it("updates role/suspension and returns only safe fields", async () => {
    asAdmin();
    db.user.findUnique.mockResolvedValueOnce({ systemRole: "ADMIN", suspended: false }).mockResolvedValue({ id: "u1" });
    db.user.update.mockResolvedValue({ id: "u1", systemRole: "TEACHER" });
    const res = await patch("u1", { systemRole: "TEACHER", suspended: false });
    expect(res.status).toBe(200);
    const args = db.user.update.mock.calls[0][0];
    expect(db.accountChange.create).toHaveBeenCalledOnce();
    expect(args.data).toEqual({ systemRole: "TEACHER", suspended: false });
    expect(args.select).toBe(ADMIN_USER_SELECT);
    expect(ADMIN_USER_SELECT).not.toHaveProperty("passwordHash");
  });

  it("audits a deactivation and reports classes left without a teacher", async () => {
    asAdmin();
    db.user.findUnique
      .mockResolvedValueOnce({ systemRole: "ADMIN", suspended: false })
      .mockResolvedValue({ systemRole: "TEACHER", suspended: false });
    db.user.update.mockResolvedValue({ id: "u1", systemRole: "TEACHER", suspended: true });
    db.class.count.mockResolvedValue(2);
    const res = await patch("u1", { suspended: true });
    expect(await res.json()).toMatchObject({ user: { suspended: true }, classesWithoutTeacher: 2 });
    expect(db.accountChange.create).toHaveBeenCalledWith({
      data: {
        actorId: "admin1",
        targetId: "u1",
        before: { systemRole: "TEACHER", suspended: false },
        after: { systemRole: "TEACHER", suspended: true },
      },
    });
  });
});
