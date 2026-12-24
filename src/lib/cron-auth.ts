import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/** True when the request carries `Authorization: Bearer $CRON_SECRET`. */
export function hasCronSecret(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/** Gate for scheduler-triggered routes. Returns the refusal to send, or null.
 *  These routes have no session and must stay out of the middleware matcher. */
export function denyUnlessCron(req: Request): NextResponse | null {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  }
  return hasCronSecret(req) ? null : NextResponse.json({ error: "Forbidden" }, { status: 403 });
}
