import { NextResponse } from "next/server";
import { z } from "zod";
import { EmailDigest, NotificationType, SubmissionStatus } from "@prisma/client";
import { requireSession } from "@/lib/auth";
import { sendEmail } from "@/lib/email";
import { renderNotificationEmail } from "@/lib/email-templates";
import { recordGradeChange } from "@/lib/gradebook-service";
import { isTeacherRole } from "@/lib/permissions";
import { withSubmissionTransaction } from "@/lib/submission-transaction";

const schema = z.object({
  points: z.number().min(0).optional(),
  maxPoints: z.number().min(0).optional(),
  feedback: z.string().optional(),
  privateComment: z.string().optional(),
  returnToStudent: z.boolean().optional(),
  /** Kept in the teacher-only score history. */
  reason: z.string().trim().min(1).max(500).optional(),
});

export async function PATCH(req: Request, { params }: { params: { submissionId: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  try {
    const data = schema.parse(await req.json());
    const { response, email } = await withSubmissionTransaction(async (tx) => {
      const submission = await tx.submission.findUnique({
        where: { id: params.submissionId },
        include: {
          assignment: { include: { post: true } },
          grade: true,
          student: { select: { email: true, emailDigest: true, suspended: true } },
        },
      });
      if (!submission) {
        return { response: NextResponse.json({ error: "Not found" }, { status: 404 }) };
      }
      const post = submission.assignment.post;
      const membership = await tx.classMembership.findUnique({
        where: { classId_userId: { classId: post.classId, userId: session.user.id } },
      });
      if (!membership || !isTeacherRole(membership.role)) {
        return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
      }
      const enrollment = await tx.classMembership.findUnique({
        where: { classId_userId: { classId: post.classId, userId: submission.studentId } },
      });
      if (enrollment?.role !== "STUDENT" || post.status !== "PUBLISHED") {
        return { response: NextResponse.json({ error: "Student or assignment unavailable" }, { status: 409 }) };
      }
      if (submission.status === SubmissionStatus.ASSIGNED) {
        return { response: NextResponse.json({ error: "Work has not been turned in" }, { status: 409 }) };
      }

      const previous = submission.grade;
      const points = data.points ?? previous?.points ?? null;
      const maxPoints = data.maxPoints ?? previous?.maxPoints ?? post.points ?? 100;
      if (points !== null && points > maxPoints) {
        return { response: NextResponse.json({ error: "Points cannot exceed maximum" }, { status: 400 }) };
      }
      const feedback = data.feedback ?? previous?.feedback ?? null;
      const returning = data.returnToStudent === true;
      if (returning && previous?.returnedSnapshot) {
        const last = previous.returnedSnapshot as Record<string, unknown>;
        if (last.points === points && last.maxPoints === maxPoints && last.feedback === feedback) {
          // Replaying a return must not overwrite a more recent private draft.
          return { response: NextResponse.json({ grade: previous }) };
        }
      }
      const values = {
        graderId: session.user.id,
        points,
        maxPoints,
        feedback,
        privateComment: data.privateComment,
        ...(returning && {
          returnedAt: new Date(),
          returnedSnapshot: { points, maxPoints, feedback },
        }),
      };
      const grade = await tx.grade.upsert({
        where: { submissionId: submission.id },
        create: { submissionId: submission.id, ...values },
        update: values,
      });

      await recordGradeChange(tx, {
        assignmentId: submission.assignmentId,
        post,
        studentId: submission.studentId,
        actorId: session.user.id,
        previous,
        points,
        maxPoints,
        returned: returning,
        reason: data.reason,
      });

      await tx.submission.update({
        where: { id: submission.id },
        data: { status: grade.returnedAt ? SubmissionStatus.RETURNED : SubmissionStatus.GRADED },
      });

      const response = NextResponse.json({ grade });
      if (!returning) return { response };
      const notice = {
        type: NotificationType.GRADE_POSTED,
        title: `Grade posted: ${post.title}`,
        link: `/class/${post.classId}/assignments/${post.id}`,
      };
      await tx.notification.create({ data: { ...notice, userId: submission.studentId } });
      const student = submission.student;
      return {
        response,
        email: student.emailDigest === EmailDigest.IMMEDIATE && !student.suspended
          ? { to: student.email, notice }
          : undefined,
      };
    });

    if (email) {
      try {
        const rendered = renderNotificationEmail(email.notice, process.env.NEXTAUTH_URL ?? "http://localhost:3000");
        await sendEmail({ to: email.to, ...rendered });
      } catch (error) {
        console.error("[grades] immediate email dispatch failed:", error);
      }
    }
    return response;
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors }, { status: 400 });
    }
    return NextResponse.json({ error: "Grade failed" }, { status: 500 });
  }
}
