import { NextResponse } from "next/server";
import { PostType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { releasedClassworkStatuses } from "@/lib/classwork-access";
import { requireClassAccess } from "@/lib/permissions";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } }
) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const membership = await requireClassAccess(session.user.id, params.id);
  if (!membership) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const statuses = releasedClassworkStatuses(membership.role);
  if (!statuses.length) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const posts = await prisma.post.findMany({
    where: {
      classId: params.id,
      type: { in: [PostType.ASSIGNMENT, PostType.QUESTION, PostType.MATERIAL] },
      status: { in: statuses },
    },
    orderBy: [{ category: { order: "asc" } }, { dueDate: "asc" }],
    include: {
      category: true,
      assignment: membership.role === "STUDENT" ? false : {
        include: { _count: { select: { submissions: true } } },
      },
    },
  });
  const categories = await prisma.assignmentCategory.findMany({
    where: {
      classId: params.id,
      // Topic names can give away hidden classwork.
      ...(membership.role === "STUDENT" ? { posts: { some: { status: "PUBLISHED" } } } : {}),
    },
    orderBy: { order: "asc" },
  });
  return NextResponse.json({ posts, categories });
}
