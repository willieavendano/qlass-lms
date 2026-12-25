import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { account: { findMany } } }));

import { coversScopes } from "@/lib/account-linking";
import { CONNECT_SCOPES, getGoogleAccount } from "@/lib/google";

beforeEach(() => vi.clearAllMocks());

describe("getGoogleAccount", () => {
  const basic = { id: "basic", access_token: "t", scope: "openid email profile" };
  const classroom = { id: "classroom", access_token: "t", scope: CONNECT_SCOPES };

  it("chooses the identity with Classroom access, in either order", async () => {
    for (const rows of [[basic, classroom], [classroom, basic]]) {
      findMany.mockResolvedValue(rows);
      expect((await getGoogleAccount("u1")).id).toBe("classroom");
    }
  });

  it("says whether Google is missing or lacks Classroom access", async () => {
    findMany.mockResolvedValue([]);
    await expect(getGoogleAccount("u1")).rejects.toMatchObject({ reason: "not_connected" });
    findMany.mockResolvedValue([basic]);
    await expect(getGoogleAccount("u1")).rejects.toMatchObject({ reason: "missing_scopes" });
  });
});

describe("coversScopes", () => {
  it("accepts only a grant at least as wide as the stored one", () => {
    expect(coversScopes("a b", "b a")).toBe(true);
    expect(coversScopes("a b c", "a")).toBe(true);
    expect(coversScopes("a", null)).toBe(true);
    expect(coversScopes("a", "a b")).toBe(false);
    expect(coversScopes(undefined, "a")).toBe(false);
  });
});
