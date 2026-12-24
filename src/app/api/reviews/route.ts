import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { reviewErrorResponse } from "@/lib/unit-review-response";
import { listInbox } from "@/lib/unit-review-service";

export const dynamic = "force-dynamic";

/** Units the signed-in staff member has been asked to review. */
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;
  try {
    return NextResponse.json({ reviews: await listInbox(session.user) });
  } catch (error) {
    return reviewErrorResponse(error);
  }
}
