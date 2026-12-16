import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
  canAccessClassSettings,
  rosterOrderByForRole,
  rosterSelectForRole,
  visibleRosterRoles,
} from "@/lib/class-privacy";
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

  const showTeacherFields = canAccessClassSettings(membership.role);
  const classroom = showTeacherFields
    ? await prisma.class.findUnique({
        where: { id: params.id },
        select: { joinCode: true },
      })
    : null;

  const members = await prisma.classMembership.findMany({
    where: {
      classId: params.id,
      role: { in: visibleRosterRoles(membership.role) },
    },
    select: rosterSelectForRole(membership.role),
    orderBy: rosterOrderByForRole(membership.role),
  });

  return NextResponse.json({
    members,
    viewerRole: membership.role,
    ...(showTeacherFields ? { joinCode: classroom?.joinCode } : {}),
  });
}
