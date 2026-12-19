import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { releasedClassworkStatuses } from "@/lib/classwork-access";
import { readReturnedGrade, returnedGradeSelect } from "@/lib/returned-grade";
import { z } from "zod";
import { emailImmediateRecipients } from "@/lib/notify";
import { NotificationType } from "@prisma/client";
import { requireTeacherInClass, requireClassAccess } from "@/lib/permissions";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } }
) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const post = await prisma.post.findUnique({
    where: { id: params.id },
    include: {
      assignment: {
        include: {
          submissions: {
            where: { studentId: session.user.id },
            include: { grade: { select: returnedGradeSelect }, attachments: true },
          },
          rubric: true,
        },
      },
      attachments: true,
      author: { select: { id: true, name: true, image: true } },
      category: true,
    },
  });
  if (!post) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const membership = await requireClassAccess(session.user.id, post.classId);
  if (!membership) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!releasedClassworkStatuses(membership.role).includes(post.status)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const assignment = post.assignment && {
    ...post.assignment,
    submissions: post.assignment.submissions.map((submission) => ({
      ...submission,
      grade: readReturnedGrade(submission.grade),
    })),
  };
  return NextResponse.json({ post: { ...post, assignment }, membership });
}

// Standalone assignment drafts have no AgentRun. Release only the exact
// version reviewed in the teacher's detail view.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const parsed = z.object({ publish: z.literal(true), updatedAt: z.string().datetime() })
    .strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid approval" }, { status: 400 });
  const post = await prisma.post.findUnique({ where: { id: params.id }, select: { classId: true, title: true } });
  if (!post || !(await requireTeacherInClass(session.user.id, post.classId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const notice = {
    type: NotificationType.ASSIGNMENT_DUE,
    title: "New assignment: " + post.title,
    link: "/class/" + post.classId + "/assignments/" + params.id,
  };
  const recipients = await prisma.$transaction(async (tx) => {
    const result = await tx.post.updateMany({
      where: {
        id: params.id, classId: post.classId, type: "ASSIGNMENT", status: "DRAFT",
        updatedAt: new Date(parsed.data.updatedAt), assignment: { isNot: null },
      },
      data: { status: "PUBLISHED", publishedAt: new Date() },
    });
    if (!result.count) return null;
    const students = await tx.classMembership.findMany({
      where: { classId: post.classId, role: "STUDENT", muted: false, user: { suspended: false } },
      select: { userId: true },
    });
    if (students.length) {
      await tx.notification.createMany({ data: students.map(({ userId }) => ({ userId, ...notice })) });
    }
    return students.map((s) => s.userId);
  });
  if (!recipients) return NextResponse.json({ error: "Refresh the assignment before posting" }, { status: 409 });
  await emailImmediateRecipients(recipients, notice);
  return NextResponse.json({ ok: true });
}
