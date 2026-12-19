import { NextResponse } from "next/server";
import { loadImportDocument } from "@/lib/curriculum-placement";
import { requireCurriculumTeacher } from "../../guard";

/** One of the caller's own earlier uploads. */
export async function GET(
  _req: Request,
  { params }: { params: { id: string; importId: string } }
) {
  const userId = await requireCurriculumTeacher(params.id);
  if (userId instanceof Response) return userId;
  const document = await loadImportDocument(userId, params.importId);
  if (!document) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ document });
}
