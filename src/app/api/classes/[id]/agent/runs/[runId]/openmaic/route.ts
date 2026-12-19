import { requireSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { openMaicSource } from "@/lib/openmaic";
import { requireTeacherInClass } from "@/lib/permissions";

export async function GET(req: Request, { params }: { params: { id: string; runId: string } }) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  if (!(await requireTeacherInClass(session.user.id, params.id))) {
    return new Response("Forbidden", { status: 403 });
  }
  const run = await prisma.agentRun.findFirst({
    where: { classId: params.id, id: params.runId, status: { in: ["REVIEW", "PUBLISHED"] } },
    select: { drafts: true, updatedAt: true },
  });
  if (!run) return new Response("Unit unavailable", { status: 404 });
  if (new URL(req.url).searchParams.get("version") !== run.updatedAt.toISOString()) {
    return new Response("Reload the saved unit before exporting.", { status: 409 });
  }
  const source = openMaicSource(run.drafts);
  if (!source) return new Response("Invalid unit content", { status: 422 });
  return new Response(source, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": 'attachment; filename="qlass-unit.md"',
      "X-Content-Type-Options": "nosniff",
    },
  });
}
