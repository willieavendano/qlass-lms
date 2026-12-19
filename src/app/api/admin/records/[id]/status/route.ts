import { NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { statusChangeSchema } from "@/lib/records";
import { changeStatus, recordErrorResponse } from "@/lib/records-service";

/** Dated status change. This is how a record is deactivated or reactivated. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  let session;
  try {
    session = await requireAdmin();
  } catch (e) {
    return authErrorResponse(e);
  }
  let input;
  try {
    input = statusChangeSchema.parse(await req.json());
  } catch (e) {
    if (e instanceof z.ZodError) return NextResponse.json({ error: e.errors }, { status: 400 });
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  try {
    return NextResponse.json(await changeStatus(session.user.id, params.id, input));
  } catch (e) {
    return recordErrorResponse(e);
  }
}
