import { NextResponse } from "next/server";
import { PostStatus, PostType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { upcomingEligibleRoles } from "@/lib/class-privacy";

export async function GET() {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const memberships = await prisma.classMembership.findMany({
    where: {
      userId: session.user.id,
      role: { in: upcomingEligibleRoles() },
      class: { archived: false },
    },
    select: { classId: true },
  });
  const classIds = memberships.map((m) => m.classId);
  if (classIds.length === 0) {
    return NextResponse.json({ upcoming: [] });
  }

  const posts = await prisma.post.findMany({
    where: {
      classId: { in: classIds },
      type: PostType.ASSIGNMENT,
      status: PostStatus.PUBLISHED,
      dueDate: { gte: new Date() },
    },
    orderBy: { dueDate: "asc" },
    take: 10,
    select: {
      id: true,
      title: true,
      dueDate: true,
      classId: true,
      class: { select: { name: true } },
    },
  });

  return NextResponse.json({
    upcoming: posts.map((p) => ({
      id: p.id,
      title: p.title,
      dueDate: p.dueDate,
      classId: p.classId,
      className: p.class.name,
    })),
  });
}
