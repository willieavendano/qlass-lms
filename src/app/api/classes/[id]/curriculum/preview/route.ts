import { NextResponse } from "next/server";
import { previewPlacement } from "@/lib/curriculum-placement";
import {
  curriculumErrorResponse,
  readJsonBody,
  requireCurriculumTeacher,
  tooManyRequests,
} from "../guard";

/** Dry run: reports what confirm would do. Writes nothing. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const userId = await requireCurriculumTeacher(params.id);
  if (userId instanceof Response) return userId;
  const limited = tooManyRequests(`curriculum-preview:${userId}`, 60);
  if (limited) return limited;
  const body = await readJsonBody(req);
  if (body instanceof Response) return body;
  try {
    return NextResponse.json({ plan: await previewPlacement(userId, body.value) });
  } catch (error) {
    return curriculumErrorResponse(error);
  }
}
