import { NextResponse } from "next/server";
import { z } from "zod";
import { ClassRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { requireClassAccess } from "@/lib/permissions";
import { loadAiConfig } from "@/lib/ai";
import { buildInputSchema, unitDraftsSchema } from "@/lib/agent/schemas";
import { planUnit, authorDrafts, reviewDrafts } from "@/lib/agent/unit-builder";
import type { UnitReview } from "@/lib/agent/schemas";

// The plan → author → review pipeline runs synchronously in this request.
// Allow the full Vercel Functions window so slow BYOK models don't get cut off.
export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const membership = await requireClassAccess(session.user.id, params.id, [
    ClassRole.OWNER,
    ClassRole.TEACHER,
  ]);
  if (!membership) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const body = await req.json();
    if (body?.drafts !== undefined) {
      const drafts = unitDraftsSchema.parse(body.drafts);
      const version = new Date();
      const run = await prisma.agentRun.create({
        data: {
          classId: params.id,
          userId: session.user.id,
          kind: "MANUAL_UNIT",
          status: "REVIEW",
          input: { topic: drafts.material.title, assignmentCount: drafts.assignments.length },
          drafts,
          updatedAt: version,
          revisions: { create: { version, editorId: session.user.id, drafts } },
        },
      });
      return NextResponse.json({ run }, { status: 201 });
    }
    const input = buildInputSchema.parse(body);
    const cfg = await loadAiConfig(session.user.id);
    if (!cfg) {
      return NextResponse.json(
        { error: "AI is not configured. Add a provider key in Settings." },
        { status: 400 }
      );
    }

    const run = await prisma.agentRun.create({
      data: {
        classId: params.id,
        userId: session.user.id,
        status: "PLANNING",
        input,
        model: `${cfg.provider}:${cfg.model}`,
      },
    });

    // Run the pipeline synchronously; persist progress on the run row.
    try {
      const memory = await prisma.courseMemory.findUnique({
        where: { classId: params.id },
      });
      const outline = await planUnit(cfg, input);
      await prisma.agentRun.update({
        where: { id: run.id },
        data: { status: "AUTHORING", outline },
      });
      const drafts = await authorDrafts(cfg, input, outline, memory?.summary);
      await prisma.agentRun.update({
        where: { id: run.id },
        data: { status: "REVIEWING", drafts },
      });

      // Advisory AI reviewer — fail open so a reviewer error never blocks the
      // teacher from reaching their drafts.
      let review: UnitReview | null = null;
      try {
        review = await reviewDrafts(cfg, input, outline, drafts);
      } catch (reviewError) {
        console.error("[agent] reviewer pass failed (continuing):", reviewError);
      }

      const version = new Date();
      const updated = await prisma.agentRun.update({
        where: { id: run.id },
        data: {
          status: "REVIEW",
          updatedAt: version,
          ...(review ? { review } : {}),
          revisions: { create: { version, editorId: session.user.id, drafts } },
        },
      });

      // Update per-course memory so later runs have context.
      await prisma.courseMemory.upsert({
        where: { classId: params.id },
        create: {
          classId: params.id,
          gradeLevel: input.gradeLevel,
          standards: input.standards,
          subject: input.topic,
          summary: `Unit drafted: ${outline.title}. Objectives: ${outline.objectives.join("; ")}`,
        },
        update: {
          summary: `Latest unit: ${outline.title}. Objectives: ${outline.objectives.join("; ")}`,
        },
      }).catch(() => console.error("[agent] Could not update course memory"));

      return NextResponse.json({ run: updated }, { status: 201 });
    } catch {
      const failed = await prisma.agentRun.update({
        where: { id: run.id },
        data: {
          status: "FAILED",
          error: "Generation failed. Check your provider settings and try again.",
        },
      });
      return NextResponse.json({ run: failed }, { status: 502 });
    }
  } catch (e) {
    if (e instanceof SyntaxError) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    if (e instanceof z.ZodError) {
      return NextResponse.json({ error: e.errors }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to start build" }, { status: 500 });
  }
}

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const membership = await requireClassAccess(session.user.id, params.id, [
    ClassRole.OWNER,
    ClassRole.TEACHER,
  ]);
  if (!membership) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const runs = await prisma.agentRun.findMany({
    where: { classId: params.id },
    orderBy: { updatedAt: "desc" },
    take: 20,
  });
  return NextResponse.json({ runs });
}
