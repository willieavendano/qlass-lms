import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { classDetailSelectForRole } from "@/lib/class-privacy";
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
  const classroom = await prisma.class.findUnique({
    where: { id: params.id },
    select: classDetailSelectForRole(membership.role),
  });
  if (!classroom) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({
    class: classroom,
    membership: {
      id: membership.id,
      classId: membership.classId,
      userId: membership.userId,
      role: membership.role,
      joinedAt: membership.joinedAt,
    },
  });
}
