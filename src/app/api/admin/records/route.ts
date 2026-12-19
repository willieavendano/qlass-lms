import { NextResponse } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { createPersonSchema, listQuerySchema } from "@/lib/records";
import { createPerson, listPeople, recordErrorResponse } from "@/lib/records-service";

export const dynamic = "force-dynamic";

/** Directory search. Returns safe directory views only. */
export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    return authErrorResponse(e);
  }
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = listQuerySchema.safeParse(params);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.errors }, { status: 400 });
  }
  return NextResponse.json(await listPeople(parsed.data));
}

/** Create a person with a student record, a staff record, or both. */
export async function POST(req: Request) {
  let session;
  try {
    session = await requireAdmin();
  } catch (e) {
    return authErrorResponse(e);
  }
  let input;
  try {
    input = createPersonSchema.parse(await req.json());
  } catch (e) {
    if (e instanceof z.ZodError) return NextResponse.json({ error: e.errors }, { status: 400 });
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  try {
    const created = await createPerson(session.user.id, input);
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    return recordErrorResponse(e);
  }
}
