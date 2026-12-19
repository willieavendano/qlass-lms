import { NextResponse } from "next/server";
import { z } from "zod";
import { SubmissionStatus, type Prisma } from "@prisma/client";
import { requireSession } from "@/lib/auth";
import { canSubmitClasswork } from "@/lib/classwork-access";
import { withSubmissionTransaction } from "@/lib/submission-transaction";

const schema = z.object({
  textResponse: z.string().optional(),
  linkUrl: z.string().url().optional(),
  attachmentIds: z.array(z.string()).optional(),
});

async function getSubmissionContext(tx: Prisma.TransactionClient, postId: string, userId: string) {
  const post = await tx.post.findUnique({
    where: { id: postId },
    include: { assignment: true },
  });
  if (!post?.assignment) {
    return { error: NextResponse.json({ error: "Not an assignment" }, { status: 404 }) };
  }
  const membership = await tx.classMembership.findUnique({
    where: { classId_userId: { classId: post.classId, userId } },
  });
  if (!membership || !canSubmitClasswork(membership.role, post.status)) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  const assignment = post.assignment;
  const key = { assignmentId_studentId: { assignmentId: assignment.id, studentId: userId } };
  const existing = await tx.submission.findUnique({
    where: key,
    include: { grade: { select: { id: true } } },
  });
  return { post, assignment, key, existing };
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  try {
    const data = schema.parse(await req.json());
    return await withSubmissionTransaction(async (tx) => {
      const { error, post, assignment, key, existing } = await getSubmissionContext(
        tx, params.id, session.user.id
      );
      if (error) return error;
      if (existing && (existing.grade || existing.status === SubmissionStatus.GRADED ||
        existing.status === SubmissionStatus.RETURNED)) {
        return NextResponse.json({ error: "Cannot change graded work" }, { status: 409 });
      }
      const turnedInAt = new Date();
      const isLate = post.dueDate ? turnedInAt > post.dueDate : false;
      if (isLate && !assignment.allowLate) {
        return NextResponse.json({ error: "Late submissions not allowed" }, { status: 400 });
      }
      const attempt = {
        status: SubmissionStatus.TURNED_IN,
        textResponse: data.textResponse,
        linkUrl: data.linkUrl,
        turnedInAt,
        isLate,
      };
      const submission = await tx.submission.upsert({
        where: key,
        create: { ...key.assignmentId_studentId, ...attempt },
        update: attempt,
      });
      if (data.attachmentIds?.length) {
        await tx.attachment.updateMany({
          where: {
            id: { in: data.attachmentIds },
            uploaderId: session.user.id,
            postId: null,
            OR: [{ submissionId: null }, { submissionId: submission.id }],
          },
          data: { submissionId: submission.id },
        });
      }
      const attachments = await tx.attachment.findMany({ where: { submissionId: submission.id } });
      return NextResponse.json({ submission: { ...submission, attachments, grade: null } });
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors }, { status: 400 });
    }
    return NextResponse.json({ error: "Submit failed" }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  return withSubmissionTransaction(async (tx) => {
    const { error, existing } = await getSubmissionContext(tx, params.id, session.user.id);
    if (error) return error;
    if (!existing || existing.status !== SubmissionStatus.TURNED_IN || existing.grade) {
      return NextResponse.json({ error: "Cannot unsubmit" }, { status: 400 });
    }
    await tx.submission.update({
      where: { id: existing.id },
      data: {
        status: SubmissionStatus.ASSIGNED,
        turnedInAt: null,
        textResponse: null,
        linkUrl: null,
        isLate: false,
      },
    });
    return NextResponse.json({ ok: true });
  });
}
