import { NextResponse } from "next/server";
import { z } from "zod";
import { unitDraftsSchema } from "@/lib/agent/schemas";
import { ClassRole, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { requireClassAccess } from "@/lib/permissions";

export async function GET(
  _req: Request,
  { params }: { params: { id: string; runId: string } }
) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const membership = await requireClassAccess(session.user.id, params.id, [
    ClassRole.OWNER,
    ClassRole.TEACHER,
  ]);
  if (!membership) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const run = await prisma.agentRun.findFirst({
    where: { id: params.runId, classId: params.id },
  });
  if (!run) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ run });
}

const edit = z.object({
  updatedAt: z.string().datetime(),
  drafts: unitDraftsSchema,
}).strict();

export async function PATCH(
  req: Request,
  { params }: { params: { id: string; runId: string } }
) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const member = await requireClassAccess(session.user.id, params.id, [ClassRole.OWNER, ClassRole.TEACHER]);
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const result = edit.safeParse(await req.json().catch(() => null));
  if (!result.success) return NextResponse.json({ error: "Check all unit fields." }, { status: 400 });

  const { updatedAt, drafts } = result.data;
  const previous = new Date(updatedAt);
  // Even two saves in the same millisecond must have distinct revision tokens.
  const version = new Date(Math.max(Date.now(), previous.getTime() + 1));
  const run = await prisma.$transaction(async (tx) => {
    const saved = await tx.agentRun.updateMany({
      where: { id: params.runId, classId: params.id, status: "REVIEW", updatedAt: previous },
      data: { drafts, updatedAt: version, review: Prisma.DbNull },
    });
    if (!saved.count) return null;
    await tx.unitRevision.create({
      data: { runId: params.runId, version, editorId: session.user.id, drafts },
    });
    return tx.agentRun.findUniqueOrThrow({ where: { id: params.runId } });
  });
  if (!run) {
    return NextResponse.json({ error: "This draft has changed. Reopen it before editing." }, { status: 409 });
  }
  return NextResponse.json({ run });
}
