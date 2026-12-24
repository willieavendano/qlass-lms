import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { requireTeacherInClass } from "@/lib/permissions";
import { rateLimit, tooManyRequests } from "@/lib/ratelimit";
import { reviewRequestSchema } from "@/lib/unit-review";
import { reviewErrorResponse } from "@/lib/unit-review-response";
import { listUnitReviews, requestReview } from "@/lib/unit-review-service";

type Context = { params: { id: string; runId: string } };

/** Colleague review history for one unit. Class teachers only. */
export async function GET(_req: Request, { params }: Context) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  if (!(await requireTeacherInClass(session.user.id, params.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    return NextResponse.json({ reviews: await listUnitReviews(session.user.id, params.id, params.runId) });
  } catch (error) {
    return reviewErrorResponse(error);
  }
}

/** Ask a named colleague to review one exact saved version. */
export async function POST(req: Request, { params }: Context) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  if (!(await requireTeacherInClass(session.user.id, params.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const limit = rateLimit(`review-request:${session.user.id}`, { limit: 30, windowMs: 60 * 60 * 1000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfterMs);
  const parsed = reviewRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter your colleague's email address." }, { status: 400 });
  }
  try {
    const { id, created } = await requestReview(session.user, params.id, params.runId, parsed.data);
    return NextResponse.json({ id }, { status: created ? 201 : 200 });
  } catch (error) {
    return reviewErrorResponse(error);
  }
}
