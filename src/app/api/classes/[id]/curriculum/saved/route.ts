import { NextResponse } from "next/server";
import { loadSavedUnitsDocument } from "@/lib/curriculum-placement";
import { requireCurriculumTeacher } from "../guard";

/** This class's saved Unit Builder units, as a curriculum document. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const userId = await requireCurriculumTeacher(params.id);
  if (userId instanceof Response) return userId;
  const document = await loadSavedUnitsDocument(params.id);
  if (!document) {
    return NextResponse.json({ error: "This class has no saved units yet." }, { status: 404 });
  }
  return NextResponse.json({ document });
}
