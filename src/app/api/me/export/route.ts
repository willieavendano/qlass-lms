import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { readReturnedGrade, returnedGradeSelect } from "@/lib/returned-grade";
import { buildUserExport } from "@/lib/export";
import { recordDataExport } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * Downloads the signed-in user's own data as JSON. Not everything: see
 * docs/privacy.md for what is left out. Grades appear only once returned.
 */
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const userId = session.user.id;

  const [user, memberships, posts, submissions, comments, notifications] =
    await Promise.all([
      prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          systemRole: true,
          emailDigest: true,
          createdAt: true,
        },
      }),
      prisma.classMembership.findMany({
        where: { userId },
        select: {
          role: true,
          joinedAt: true,
          class: { select: { id: true, name: true } },
        },
      }),
      prisma.post.findMany({
        where: { authorId: userId },
        select: {
          id: true,
          classId: true,
          type: true,
          status: true,
          title: true,
          content: true,
          aiGenerated: true,
          createdAt: true,
        },
      }),
      prisma.submission.findMany({
        where: { studentId: userId },
        select: {
          id: true,
          status: true,
          turnedInAt: true,
          textResponse: true,
          linkUrl: true,
          assignment: { select: { post: { select: { title: true, classId: true } } } },
          grade: { select: returnedGradeSelect },
          attachments: { select: { fileName: true, mimeType: true, size: true } },
        },
      }),
      prisma.comment.findMany({
        where: { authorId: userId },
        select: { id: true, content: true, createdAt: true },
      }),
      prisma.notification.findMany({
        where: { userId },
        select: { type: true, title: true, body: true, read: true, createdAt: true },
      }),
    ]);

  const doc = buildUserExport({
    generatedAt: new Date(),
    profile: user,
    memberships,
    authoredPosts: posts,
    submissions: submissions.map((s) => ({
      id: s.id,
      status: s.status,
      turnedInAt: s.turnedInAt,
      textResponse: s.textResponse,
      linkUrl: s.linkUrl,
      assignmentTitle: s.assignment.post.title,
      classId: s.assignment.post.classId,
      grade: readReturnedGrade(s.grade),
      attachments: s.attachments,
    })),
    comments,
    notifications: notifications.map((notification) =>
      notification.type === "GRADE_POSTED" ? { ...notification, body: null } : notification
    ),
  });

  // Audited before release: if this write fails, nothing is downloaded.
  await recordDataExport(userId, "ACCOUNT", userId);

  return new NextResponse(JSON.stringify(doc, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="qlass-export-${
        new Date().toISOString().slice(0, 10)
      }.json"`,
    },
  });
}
