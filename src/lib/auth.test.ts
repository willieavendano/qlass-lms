import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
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

import {
  authOptions,
  authErrorResponse,
  requireAdmin,
  SessionRevokedError,
  syncTokenWithDatabase,
} from "@/lib/auth";

beforeEach(() => vi.clearAllMocks());

describe("syncTokenWithDatabase", () => {
  it("takes systemRole from the database, not the token", async () => {
    db.user.findUnique.mockResolvedValue({
      id: "u1",
      systemRole: "STUDENT",
      suspended: false,
    });
    const token = await syncTokenWithDatabase({
      id: "u1",
      systemRole: "ADMIN",
    } as never);
    expect(token.systemRole).toBe("STUDENT");
    expect(db.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "u1" } })
    );
  });

  it("picks up a promotion made after sign-in", async () => {
    db.user.findUnique.mockResolvedValue({
      id: "u1",
      systemRole: "TEACHER",
      suspended: false,
    });
    const token = await syncTokenWithDatabase({
      id: "u1",
      systemRole: "STUDENT",
    } as never);
    expect(token.systemRole).toBe("TEACHER");
  });

  it("revokes a suspended user's session", async () => {
    db.user.findUnique.mockResolvedValue({
      id: "u1",
      systemRole: "TEACHER",
      suspended: true,
    });
    await expect(
      syncTokenWithDatabase({ id: "u1", systemRole: "TEACHER" } as never)
    ).rejects.toBeInstanceOf(SessionRevokedError);
  });

  it("revokes a session whose user was deleted", async () => {
    db.user.findUnique.mockResolvedValue(null);
    await expect(
      syncTokenWithDatabase({ id: "gone", systemRole: "ADMIN" } as never)
    ).rejects.toBeInstanceOf(SessionRevokedError);
  });

  it("falls back to email lookup for legacy tokens without an id", async () => {
    db.user.findUnique.mockResolvedValue({
      id: "u2",
      systemRole: "STUDENT",
      suspended: false,
    });
    const token = await syncTokenWithDatabase({
      email: "A@Example.com",
    } as never);
    expect(token.id).toBe("u2");
    expect(db.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: "a@example.com" } })
    );
  });

  it("revokes a token with neither id nor email", async () => {
    await expect(syncTokenWithDatabase({} as never)).rejects.toBeInstanceOf(
      SessionRevokedError
    );
  });
});

describe("authOptions.callbacks.jwt", () => {
  const jwt = authOptions.callbacks!.jwt!;

  it("ignores client-supplied systemRole on session update", async () => {
    db.user.findUnique.mockResolvedValue({
      id: "u1",
      systemRole: "STUDENT",
      suspended: false,
    });
    const token = await jwt({
      token: { id: "u1", systemRole: "STUDENT" },
      trigger: "update",
      session: { systemRole: "ADMIN" },
    } as never);
    expect(token.systemRole).toBe("STUDENT");
  });

  it("uses the signed-in user's id on first sign-in", async () => {
    db.user.findUnique.mockResolvedValue({
      id: "u9",
      systemRole: "TEACHER",
      suspended: false,
    });
    const token = await jwt({
      token: {},
      user: { id: "u9", systemRole: "ADMIN" },
    } as never);
    expect(token).toMatchObject({ id: "u9", systemRole: "TEACHER" });
  });
});

describe("authOptions.callbacks.signIn", () => {
  const signIn = authOptions.callbacks!.signIn!;

  it("blocks suspended OAuth users", async () => {
    db.user.findUnique.mockResolvedValue({ suspended: true });
    expect(await signIn({ user: { email: "s@x.com" } } as never)).toBe(false);
  });

  it("allows active and brand-new OAuth users", async () => {
    db.user.findUnique.mockResolvedValue({ suspended: false });
    expect(await signIn({ user: { email: "a@x.com" } } as never)).toBe(true);
    db.user.findUnique.mockResolvedValue(null);
    expect(await signIn({ user: { email: "new@x.com" } } as never)).toBe(true);
  });
});

describe("requireAdmin", () => {
  it("401s without a session", async () => {
    getServerSession.mockResolvedValue(null);
    const res = await requireAdmin().catch((e) => authErrorResponse(e));
    expect((res as Response).status).toBe(401);
  });

  it("403s for non-admins", async () => {
    getServerSession.mockResolvedValue({
      user: { id: "u1", systemRole: "TEACHER" },
    });
    const res = await requireAdmin().catch((e) => authErrorResponse(e));
    expect((res as Response).status).toBe(403);
  });

  it("returns the session for admins", async () => {
    const session = { user: { id: "a1", systemRole: "ADMIN" } };
    getServerSession.mockResolvedValue(session);
    expect(await requireAdmin()).toBe(session);
  });
});

describe("authErrorResponse", () => {
  it("rethrows non-Response errors", () => {
    expect(() => authErrorResponse(new Error("boom"))).toThrow("boom");
  });
});
