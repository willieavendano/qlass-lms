import { NextResponse } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { noticeSchema, saveInstanceNotice } from "@/lib/instance-notice";

/** Set the alpha indicator and the contact shown on the public privacy page. */
export async function PATCH(req: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    return authErrorResponse(e);
  }
  const parsed = noticeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
  }
  return NextResponse.json({ notice: await saveInstanceNotice(parsed.data) });
}
