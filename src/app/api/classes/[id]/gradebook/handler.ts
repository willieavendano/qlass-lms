import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { GradebookError } from "@/lib/gradebook-service";
import { requireTeacherInClass } from "@/lib/permissions";

/** Every gradebook route is for teachers of the class in the URL, and no one else. */
export async function gradebookRoute(
  classId: string,
  work: (userId: string) => Promise<unknown>,
  status = 200
) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  if (!(await requireTeacherInClass(session.user.id, classId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const body = await work(session.user.id);
    return NextResponse.json(body ?? { ok: true }, { status, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message ?? "Invalid request" }, { status: 400 });
    }
    if (error instanceof GradebookError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code)) {
      return NextResponse.json({ error: "Someone else changed this. Refresh and try again." }, { status: 409 });
    }
    // The error itself may quote scores, so only its kind is logged.
    console.error("[gradebook] request failed:", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "Gradebook request failed" }, { status: 500 });
  }
}

export const readBody = (req: Request) => req.json().catch(() => null);
