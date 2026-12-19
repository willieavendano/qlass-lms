import { NextResponse } from "next/server";
import { CURRICULUM_LIMITS } from "@/lib/curriculum";
import { listImports, listTargetClasses } from "@/lib/curriculum-placement";
import { requireCurriculumTeacher } from "./guard";

/** Sections the teacher may place into, and their own earlier uploads. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const userId = await requireCurriculumTeacher(params.id);
  if (userId instanceof Response) return userId;
  const [targets, imports] = await Promise.all([listTargetClasses(userId), listImports(userId)]);
  return NextResponse.json({
    targets: targets.map((target) => ({ ...target, current: target.id === params.id })),
    imports,
    limits: CURRICULUM_LIMITS,
  });
}
