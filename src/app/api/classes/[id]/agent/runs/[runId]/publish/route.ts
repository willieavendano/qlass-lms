import { NextResponse } from "next/server";
import { z } from "zod";
import { ClassRole, NotificationType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { requireTeacherInClass } from "@/lib/permissions";
import { unitDraftsSchema, unitOutlineSchema } from "@/lib/agent/schemas";
import { emailImmediateRecipients } from "@/lib/notify";

const approval = z.object({ updatedAt: z.string().datetime() }).strict();
const receipt = z.object({
  version: z.string(),
  createdPostIds: z.array(z.string()),
});

export async function POST(
  req: Request,
  { params }: { params: { id: string; runId: string } }
) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const { user } = session;
  if (!(await requireTeacherInClass(user.id, params.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const parsed = approval.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Review and save the unit before publishing." }, { status: 400 });
  }

  const classId = params.id;
  const version = new Date(parsed.data.updatedAt);
  const key = { id: params.runId, classId };
  const result = await prisma.$transaction(async (tx) => {
    // This conditional write holds the run lock through publication. A second
    // request waits for commit, then reads the first request's receipt.
    const claim = await tx.agentRun.updateMany({
      where: { ...key, status: "REVIEW", updatedAt: version },
      data: { status: "PUBLISHING" },
    });
    const run = await tx.agentRun.findFirst({ where: key });
    if (!run) return { response: NextResponse.json({ error: "Unit not found" }, { status: 404 }) };
    if (!claim.count) {
      const prior = receipt.safeParse(run.publication);
      if (run.status === "PUBLISHED" && prior.success && prior.data.version === version.toISOString()) {
        return { response: NextResponse.json({ run, createdPostIds: prior.data.createdPostIds }) };
      }
      return { response: NextResponse.json({ error: "Reopen this unit to review the latest version." }, { status: 409 }) };
    }

    const drafts = unitDraftsSchema.parse(run.drafts);
    const outline = unitOutlineSchema.safeParse(run.outline);
    const category = await tx.assignmentCategory.create({
      data: { classId, name: outline.success ? outline.data.title : drafts.material.title },
    });
    const common = {
      classId,
      authorId: user.id,
      status: "PUBLISHED" as const,
      categoryId: category.id,
      publishedAt: new Date(),
      aiGenerated: run.kind === "UNIT_BUILD",
    };
    const createdPostIds: string[] = [];
    for (const item of drafts.assignments) {
      const questions = item.questions.map((q, i) => (i + 1) + ". " + q).join("\n");
      const post = await tx.post.create({
        data: {
          ...common, type: "ASSIGNMENT", title: item.title, points: item.points,
          dueDate: item.dueDate ? new Date(item.dueDate) : null,
          assignment: { create: { instructions: item.instructions + "\n\nQuestions:\n" + questions } },
        },
      });
      createdPostIds.push(post.id);
    }
    const material = await tx.post.create({
      data: { ...common, type: "MATERIAL", title: drafts.material.title, content: drafts.material.body },
    });
    createdPostIds.push(material.id);

    const students = await tx.classMembership.findMany({
      where: { classId, role: ClassRole.STUDENT, muted: false, user: { suspended: false } },
      select: { userId: true },
    });
    const notice = {
      type: NotificationType.ASSIGNMENT_DUE,
      title: "New classwork in your class",
      body: category.name,
      link: "/class/" + classId + "/classwork",
    };
    if (students.length) {
      await tx.notification.createMany({ data: students.map(({ userId }) => ({ userId, ...notice })) });
    }
    const published = await tx.agentRun.update({
      where: { id: run.id },
      data: {
        status: "PUBLISHED",
        publication: {
          version: version.toISOString(), approvedBy: user.id,
          publishedAt: common.publishedAt.toISOString(), createdPostIds,
        },
      },
    });
    return {
      response: NextResponse.json({ run: published, createdPostIds }),
      notify: { ids: students.map((student) => student.userId), notice },
    };
  });
  if (result.notify) await emailImmediateRecipients(result.notify.ids, result.notify.notice);
  return result.response;
}
