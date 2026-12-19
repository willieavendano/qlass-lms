import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { requireTeacherInClass } from "@/lib/permissions";
import { interruptedRuns } from "@/lib/agent/worker-state";

export async function POST(req: Request, { params }: { params: { id: string; runId: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  if (!(await requireTeacherInClass(session.user.id, params.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!z.object({}).strict().safeParse(await req.json().catch(() => null)).success) {
    return NextResponse.json({ error: "Expected an empty JSON object." }, { status: 400 });
  }

  const where = { id: params.runId, classId: params.id };
  const run = await prisma.$transaction(async (tx) => {
    const existing = await tx.agentRun.findFirst({ where });
    if (!existing) return 404 as const;
    if (existing.userId !== session.user.id) return 403 as const;
    const updated = await tx.agentRun.updateMany({
      where: {
        ...where,
        kind: "UNIT_BUILD",
        userId: session.user.id,
        OR: [{ status: "FAILED" }, interruptedRuns(new Date())],
      },
      data: { status: "PENDING", error: null, leaseToken: null, leaseExpiresAt: null },
    });
    if (!updated.count) return 409 as const;
    return tx.agentRun.findUniqueOrThrow({ where });
  });
  if (run === 404) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (run === 403) return NextResponse.json({ error: "Only the run creator can retry it." }, { status: 403 });
  if (run === 409) return NextResponse.json({ error: "This run is not eligible for retry." }, { status: 409 });
  return NextResponse.json({ run }, { status: 202 });
}
