import { NextResponse } from "next/server";
import { z } from "zod";
import { ClassRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { requireClassAccess } from "@/lib/permissions";
import { loadAiConfig } from "@/lib/ai";
import { buildInputSchema, unitDraftsSchema } from "@/lib/agent/schemas";
import { validateWorkerProvider } from "@/lib/agent/worker-policy";
import { reviewSummaries } from "@/lib/unit-review-service";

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

    const providerError = validateWorkerProvider(cfg);
    if (providerError) return NextResponse.json({ error: providerError }, { status: 400 });

    const run = await prisma.agentRun.create({
      data: {
        classId: params.id,
        userId: session.user.id,
        status: "PENDING",
        input,
        model: `${cfg.provider}:${cfg.model}`,
      },
    });
    return NextResponse.json({ run }, { status: 202 });
  } catch (e) {
    if (e instanceof SyntaxError) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    if (e instanceof z.ZodError) {
      return NextResponse.json({ error: e.errors }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to start build" }, { status: 500 });
  }
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const membership = await requireClassAccess(session.user.id, params.id, [
    ClassRole.OWNER,
    ClassRole.TEACHER,
  ]);
  if (!membership) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const cursor = new URL(req.url).searchParams.get("cursor");
  const anchor = cursor && await prisma.agentRun.findFirst({
    where: { id: cursor, classId: params.id },
    select: { updatedAt: true, id: true },
  });
  if (cursor && !anchor) return NextResponse.json({ error: "Refresh the saved units list." }, { status: 400 });
  const runs = await prisma.agentRun.findMany({
    where: {
      classId: params.id,
      ...(anchor ? { OR: [
        { updatedAt: { lt: anchor.updatedAt } },
        { updatedAt: anchor.updatedAt, id: { lt: anchor.id } },
      ] } : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 21,
    omit: { leaseToken: true, leaseExpiresAt: true, reviewCompleted: true },
  });
  const page = runs.slice(0, 20);
  const reviews = await reviewSummaries(page);
  return NextResponse.json({
    runs: page.map((run) => ({ ...run, colleagueReview: reviews.get(run.id) ?? null })),
    nextCursor: runs.length > 20 ? runs[19].id : null,
  });
}
