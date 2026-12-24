import { NextResponse } from "next/server";
import { z } from "zod";
import { ClassRole, SystemRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { ADMIN_USER_SELECT } from "@/lib/permissions";

const TEACHING_ROLES = [ClassRole.OWNER, ClassRole.TEACHER];

const patchSchema = z
  .object({
    suspended: z.boolean().optional(),
    systemRole: z.nativeEnum(SystemRole).optional(),
  })
  .strict()
  .refine((d) => d.suspended !== undefined || d.systemRole !== undefined, {
    message: "Provide suspended and/or systemRole",
  });

/**
 * Change a role, or deactivate/reactivate an account. `suspended` is the one
 * deactivation mechanism: sign-in is refused, existing sessions stop at the
 * next request, and posts, submissions, grades and memberships stay as they are.
 */
export async function PATCH(
  req: Request,
  { params }: { params: { id: string } }
) {
  let session;
  try {
    session = await requireAdmin();
  } catch (e) {
    return authErrorResponse(e);
  }

  let data: z.infer<typeof patchSchema>;
  try {
    data = patchSchema.parse(await req.json());
  } catch (e) {
    if (e instanceof z.ZodError) {
      return NextResponse.json({ error: e.errors }, { status: 400 });
    }
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Prevent accidental self-lockout. Recheck authority inside the transaction
  // so two admins cannot concurrently disable one another.
  if (params.id === session.user.id) {
    return NextResponse.json(
      { error: "You cannot change your own role or suspension status" },
      { status: 400 }
    );
  }

  return prisma.$transaction(async (tx) => {
    const actor = await tx.user.findUnique({
      where: { id: session.user.id },
      select: { systemRole: true, suspended: true },
    });
    if (!actor || actor.suspended || actor.systemRole !== SystemRole.ADMIN) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const target = await tx.user.findUnique({
      where: { id: params.id },
      select: { systemRole: true, suspended: true },
    });
    if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
    const user = await tx.user.update({
      where: { id: params.id },
      data,
      select: ADMIN_USER_SELECT,
    });
    await tx.accountChange.create({
      data: {
        actorId: session.user.id,
        targetId: params.id,
        before: target,
        after: { systemRole: user.systemRole, suspended: user.suspended },
      },
    });
    // Deactivation keeps every class. Say how many are left with nobody who
    // can teach them; the count only, since admins cannot browse classes.
    const classesWithoutTeacher = data.suspended
      ? await tx.class.count({
          where: {
            archived: false,
            memberships: {
              some: { userId: params.id, role: { in: TEACHING_ROLES } },
              none: { role: { in: TEACHING_ROLES }, user: { suspended: false } },
            },
          },
        })
      : 0;
    return NextResponse.json({ user, classesWithoutTeacher });
  }, { isolationLevel: "Serializable" });
}
