import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { readReturnedGrade, returnedGradeSelect } from "@/lib/returned-grade";
import { buildUserExport } from "@/lib/export";
import { recordDataExport } from "@/lib/audit";
import { rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

/**
 * Downloads the signed-in user's own data as JSON. Not everything: see
 * docs/privacy.md for what is left out. Grades appear only once returned.
 */
export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const userId = session.user.id;

  // Every export writes an audit row. Cap them so one person cannot push other
  // entries out of the admin's recent-activity view.
  const limit = rateLimit(`export:account:${userId}`, { limit: 5, windowMs: 60 * 60 * 1000 });
  if (!limit.ok) {
    return NextResponse.json(
      { error: "You have downloaded your data several times in the last hour. Try again later." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)) } }
    );
  }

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

// Next answers HEAD by running GET, which would log a download that never
// happened. Refuse it instead.
export function HEAD() {
  return new NextResponse(null, { status: 405, headers: { Allow: "GET" } });
}
