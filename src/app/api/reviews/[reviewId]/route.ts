import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { reviewActionSchema } from "@/lib/unit-review";
import { reviewErrorResponse } from "@/lib/unit-review-response";
import { actOnReview, getReview } from "@/lib/unit-review-service";

type Context = { params: { reviewId: string } };

/** One review: the named reviewer while it is open, or a teacher of the class. */
export async function GET(_req: Request, { params }: Context) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  try {
    return NextResponse.json({ review: await getReview(session.user, params.reviewId) });
  } catch (error) {
    return reviewErrorResponse(error);
  }
}

/** Comment, decide or withdraw. None of these releases the unit. */
export async function POST(req: Request, { params }: Context) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const parsed = reviewActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Write a comment of up to 4,000 characters." }, { status: 400 });
  }
  try {
    await actOnReview(session.user, params.reviewId, parsed.data);
    return NextResponse.json({ review: await getReview(session.user, params.reviewId) });
  } catch (error) {
    return reviewErrorResponse(error);
  }
}
