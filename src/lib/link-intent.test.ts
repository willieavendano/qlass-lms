import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { readLinkIntent, rememberLinkIntent } from "@/lib/link-intent";

const session = { user: { id: "t1", systemRole: "TEACHER" } } as never;

async function roundTrip() {
  const res = new Response(null, { headers: { "Set-Cookie": "next-auth.state=s1; Path=/" } });
  await rememberLinkIntent(res, session);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return readLinkIntent(new NextRequest("http://test/api/auth/callback/google", { headers: { cookie } }));
}

afterEach(() => vi.unstubAllEnvs());

describe("link intent secret", () => {
  it("accepts either name NextAuth does", async () => {
    vi.stubEnv("NEXTAUTH_SECRET", "test");
    vi.stubEnv("AUTH_SECRET", undefined);
    expect(await roundTrip()).toBe("t1");
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    vi.stubEnv("AUTH_SECRET", "test");
    expect(await roundTrip()).toBe("t1");
  });

  it("fails closed without one", async () => {
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    vi.stubEnv("AUTH_SECRET", undefined);
    await expect(roundTrip()).rejects.toThrow();
  });
});
