import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { ImportRequestError } from "@/lib/classroom-import";
import { GoogleNotConnectedError } from "@/lib/google";
import { isStaffRole } from "@/lib/permissions";
import { rateLimit, tooManyRequests } from "@/lib/ratelimit";

/**
 * Every import endpoint is for teachers and admins, each limited to their own
 * imports. Returns the user id, or the 401/403 response to send instead.
 */
export async function requireImporter(): Promise<string | Response> {
  const session = await requireSession();
  if (session instanceof Response) return session;
  if (!isStaffRole(session.user.systemRole)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return session.user.id;
}

export function limitImports(action: string, userId: string, limit: number): Response | null {
  const result = rateLimit(`classroom-${action}:${userId}`, { limit, windowMs: 60_000 });
  return result.ok ? null : tooManyRequests(result.retryAfterMs);
}

export function importErrorResponse(error: unknown): Response {
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return NextResponse.json({ error: "Check the selected courses and options." }, { status: 400 });
  }
  if (error instanceof GoogleNotConnectedError) {
    return NextResponse.json({ reason: error.reason }, { status: 409 });
  }
  if (error instanceof ImportRequestError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  // Google client errors carry the bearer token, so only the type is logged.
  console.error("[classroom-import] request failed:", error instanceof Error ? error.name : "unknown error");
  return NextResponse.json({ error: "Something went wrong. Check Recent imports before trying again." }, { status: 500 });
}
