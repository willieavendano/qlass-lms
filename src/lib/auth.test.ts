import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  $queryRaw: vi.fn(),
  account: { findUnique: vi.fn() },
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

import bcrypt from "bcryptjs";
import { encode } from "next-auth/jwt";
import {
  authOptions,
  authErrorResponse,
  decodeActiveSession,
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

describe("Google sign-in without a verified address", () => {
  const signIn = authOptions.callbacks!.signIn!;
  const attempt = (email_verified?: unknown) =>
    signIn({
      user: { id: "g1", email: "a@example.invalid" },
      account: { provider: "google", providerAccountId: "g1", type: "oauth" },
      profile: { email_verified },
    } as never);

  it("is refused unless the identity is already linked", async () => {
    db.user.findUnique.mockResolvedValue({ suspended: false });
    db.account.findUnique.mockResolvedValue(null);
    for (const claim of [undefined, false, "true"]) {
      expect(await attempt(claim)).toBe(false);
    }
    expect(await attempt(true)).toBe(true);
    db.account.findUnique.mockResolvedValue({ id: "acc1" });
    expect(await attempt(false)).toBe(true);
  });

  it("still refuses a suspended user whose identity is linked", async () => {
    db.user.findUnique.mockResolvedValue({ suspended: true });
    db.account.findUnique.mockResolvedValue({ id: "acc1" });
    expect(await attempt(false)).toBe(false);
    expect(await attempt(true)).toBe(false);
  });
});

describe("sessions from before the address was verified", () => {
  const jwt = authOptions.callbacks!.jwt!;
  const verified = new Date("2026-01-01T00:00:00.123Z");
  const user = { id: "u1", systemRole: "STUDENT", suspended: false };

  it("are revoked, including ones with no recorded state", async () => {
    db.user.findUnique.mockResolvedValue({ ...user, emailVerified: verified });
    for (const emailVerifiedAt of [undefined, 0]) {
      await expect(
        syncTokenWithDatabase({ id: "u1", emailVerifiedAt } as never)
      ).rejects.toBeInstanceOf(SessionRevokedError);
      const token = await encode({ secret: "test", token: { id: "u1", emailVerifiedAt } as never });
      expect(await decodeActiveSession({ secret: "test", token })).toBeNull();
    }
  });

  it("do not include the session issued by the sign-in that verified it", async () => {
    db.user.findUnique.mockResolvedValue({ ...user, email: "a@example.invalid", emailVerified: verified });
    db.account.findUnique.mockResolvedValue({ id: "acc1", userId: "u1" });
    const issued = await jwt({
      token: {},
      user: { ...user, emailVerified: null },
      account: { type: "oauth", provider: "github", providerAccountId: "g1" },
    } as never);
    expect(await syncTokenWithDatabase(issued)).toMatchObject({ id: "u1" });
    const token = await encode({ secret: "test", token: issued });
    expect(await decodeActiveSession({ secret: "test", token })).toMatchObject({ id: "u1" });
  });

  it("are not issued to an identity that is no longer linked", async () => {
    db.user.findUnique.mockResolvedValue({ ...user, email: "a@example.invalid", emailVerified: verified });
    for (const linked of [null, { id: "acc1", userId: "u2" }]) {
      db.account.findUnique.mockResolvedValue(linked);
      await expect(
        jwt({
          token: {},
          user,
          account: { type: "oauth", provider: "github", providerAccountId: "g1" },
        } as never)
      ).rejects.toBeInstanceOf(SessionRevokedError);
    }
  });

  it("include a password login that was in flight at the time", async () => {
    const passwordHash = await bcrypt.hash("password1", 4);
    db.user.findUnique.mockResolvedValueOnce({ ...user, email: "a@example.invalid", passwordHash, emailVerified: null });
    const provider = authOptions.providers.find((p) => p.id === "credentials")!;
    const signedIn = await (
      provider.options as { authorize: (c: unknown) => Promise<unknown> }
    ).authorize({ email: "a@example.invalid", password: "password1" });
    expect(signedIn).toMatchObject({ id: "u1" });
    db.user.findUnique.mockResolvedValue({ ...user, emailVerified: verified });
    await expect(
      jwt({ token: {}, user: signedIn, account: { type: "credentials" } } as never)
    ).rejects.toBeInstanceOf(SessionRevokedError);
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
