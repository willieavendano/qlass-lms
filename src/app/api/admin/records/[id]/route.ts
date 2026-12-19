import { NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { updatePersonSchema } from "@/lib/records";
import { getPerson, recordErrorResponse, updatePerson } from "@/lib/records-service";

export const dynamic = "force-dynamic";

/** Full admin detail: profile, records, dated status history, audit trail. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    await requireAdmin();
  } catch (e) {
    return authErrorResponse(e);
  }
  try {
    return NextResponse.json(await getPerson(params.id));
  } catch (e) {
    return recordErrorResponse(e);
  }
}

/** Edit profile and record fields, link an account, or add a second role. */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  let session;
  try {
    session = await requireAdmin();
  } catch (e) {
    return authErrorResponse(e);
  }
  let input;
  try {
    input = updatePersonSchema.parse(await req.json());
  } catch (e) {
    if (e instanceof z.ZodError) return NextResponse.json({ error: e.errors }, { status: 400 });
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  try {
    return NextResponse.json(await updatePerson(session.user.id, params.id, input));
  } catch (e) {
    return recordErrorResponse(e);
  }
}
