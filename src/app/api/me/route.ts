import { NextResponse } from "next/server";
import { z } from "zod";
import { ClassRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { planClassDeletion } from "@/lib/export";

const schema = z.object({ confirmEmail: z.string().email() });

/** Deletes the signed-in user's account and their data.
 *
 *  Refuses (409) when deletion would destroy other people's data:
 *  - classes the user solely owns that still have other members
 *  - grades the user gave in classes that survive the deletion
 *  - posts the user wrote in those classes that hold other people's
 *    comments, submissions or files
 *  - units the user built in those classes that have colleague review history
 *
 *  Known limitation: uploaded storage objects are not garbage-collected yet
 *  (attachment rows are deleted; the storage layer has no delete primitive).
 */
export async function DELETE(req: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const userId = session.user.id;

  try {
    const { confirmEmail } = schema.parse(await req.json());
    if (confirmEmail.toLowerCase() !== session.user.email?.toLowerCase()) {
      return NextResponse.json(
        { error: "Confirmation email does not match your account." },
        { status: 400 }
      );
    }

    const ownedMemberships = await prisma.classMembership.findMany({
      where: { userId, role: ClassRole.OWNER },
      select: { class: { select: { id: true, name: true } } },
    });
    const owned = await Promise.all(
      ownedMemberships.map(async (m) => {
        const [otherOwnerCount, otherMemberCount] = await Promise.all([
          prisma.classMembership.count({
            where: { classId: m.class.id, role: ClassRole.OWNER, userId: { not: userId } },
          }),
          prisma.classMembership.count({
            where: { classId: m.class.id, userId: { not: userId } },
          }),
        ]);
        return { ...m.class, otherOwnerCount, otherMemberCount };
      })
    );
    const plan = planClassDeletion(owned);
    if (plan.blockingClasses.length > 0) {
      return NextResponse.json(
        {
          error:
            "You are the only owner of classes that still have members. Transfer ownership or remove members first.",
          blockingClasses: plan.blockingClasses,
        },
        { status: 409 }
      );
    }

    // Grades this user gave that live outside the classes being removed would
    // be destroyed by deleting the grader — refuse rather than lose students' grades.
    const survivingGrades = await prisma.grade.count({
      where: {
        graderId: userId,
        submission: {
          assignment: {
            post: { classId: { notIn: plan.removableClassIds } },
          },
        },
      },
    });
    if (survivingGrades > 0) {
      return NextResponse.json(
        {
          error:
            "You have posted grades in classes that would remain. Ask an admin to delete your account.",
        },
        { status: 409 }
      );
    }

    // Deleting a post cascades to everything attached to it, so refuse when a
    // surviving class would lose other people's comments, work or files.
    const sharedPosts = await prisma.post.count({
      where: {
        authorId: userId,
        classId: { notIn: plan.removableClassIds },
        OR: [
          { comments: { some: { authorId: { not: userId } } } },
          { attachments: { some: { uploaderId: { not: userId } } } },
          { assignment: { submissions: { some: { studentId: { not: userId } } } } },
        ],
      },
    });
    if (sharedPosts > 0) {
      return NextResponse.json(
        {
          error:
            "Other people have comments, submissions or files on posts you wrote in classes that would remain. Ask an admin to delete your account.",
        },
        { status: 409 }
      );
    }

    // Units cascade to their review history, which holds a colleague's words.
    const reviewedUnits = await prisma.agentRun.count({
      where: {
        userId,
        classId: { notIn: plan.removableClassIds },
        revisions: {
          some: { colleagueReviews: { some: { events: { some: { actorId: { not: userId } } } } } },
        },
      },
    });
    if (reviewedUnits > 0) {
      return NextResponse.json(
        {
          error:
            "Units you built in classes that would remain have colleague review history, so your account cannot be deleted. Ask an admin to deactivate it instead. An admin cannot deactivate their own account, so a second admin has to do it.",
        },
        { status: 409 }
      );
    }

    await prisma.$transaction([
      // Cascades posts, memberships, submissions, categories, etc. within.
      prisma.class.deleteMany({ where: { id: { in: plan.removableClassIds } } }),
      // Replies to these comments have their parentId set null automatically.
      prisma.comment.deleteMany({ where: { authorId: userId } }),
      prisma.submission.deleteMany({ where: { studentId: userId } }),
      prisma.attachment.deleteMany({ where: { uploaderId: userId } }),
      prisma.agentRun.deleteMany({ where: { userId } }),
      prisma.post.deleteMany({ where: { authorId: userId } }),
      // Cascades memberships, notifications, sessions, accounts, AI settings.
      prisma.user.delete({ where: { id: userId } }),
    ]);

    return NextResponse.json({ deleted: true });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return NextResponse.json({ error: e.errors }, { status: 400 });
    }
    console.error("[me] account deletion failed:", e);
    return NextResponse.json({ error: "Failed to delete account" }, { status: 500 });
  }
}
