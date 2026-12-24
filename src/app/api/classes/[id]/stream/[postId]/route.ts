import { NextResponse } from "next/server";
import { z } from "zod";
import { NotificationType, PostStatus, PostType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { streamNotificationRoles } from "@/lib/class-privacy";
import { emailImmediateRecipients } from "@/lib/notify";
import { requireTeacherInClass } from "@/lib/permissions";

const approval = z.object({ publish: z.literal(true), updatedAt: z.string().datetime() }).strict();

/** Release one hidden announcement: exactly the version the teacher reviewed. */
export async function PATCH(req: Request, { params }: { params: { id: string; postId: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const userId = session.user.id;
  if (!(await requireTeacherInClass(userId, params.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = approval.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid approval" }, { status: 400 });

  const key = { id: params.postId, classId: params.id, type: PostType.ANNOUNCEMENT };
  const released = await prisma.$transaction(async (tx) => {
    const { count } = await tx.post.updateMany({
      where: { ...key, status: PostStatus.DRAFT, updatedAt: new Date(parsed.data.updatedAt) },
      data: { status: PostStatus.PUBLISHED, publishedAt: new Date() },
    });
    if (!count) return null;
    const post = await tx.post.findUniqueOrThrow({ where: { id: params.postId }, select: { title: true } });
    const members = await tx.classMembership.findMany({
      where: {
        classId: params.id,
        userId: { not: userId },
        role: { in: streamNotificationRoles() },
        muted: false,
        user: { suspended: false },
      },
      select: { userId: true },
    });
    const notice = {
      type: NotificationType.ANNOUNCEMENT,
      title: "New announcement in class",
      body: post.title,
      link: `/class/${params.id}/stream`,
    };
    const ids = members.map((m) => m.userId);
    await tx.notification.createMany({ data: ids.map((id) => ({ userId: id, ...notice })) });
    return { ids, notice };
  });
  if (!released) {
    return NextResponse.json({ error: "Refresh the stream before posting this announcement." }, { status: 409 });
  }
  await emailImmediateRecipients(released.ids, released.notice);
  return NextResponse.json({ ok: true });
}
