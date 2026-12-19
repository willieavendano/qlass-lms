import { NextResponse } from "next/server";
import { z } from "zod";
import { confirmPlacement } from "@/lib/curriculum-placement";
import {
  curriculumErrorResponse,
  readJsonBody,
  requireCurriculumTeacher,
  tooManyRequests,
} from "../guard";

const envelope = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }).passthrough();

/**
 * Write the previewed plan as hidden Unit Builder drafts. Creates no posts,
 * notifications or grades; releasing stays a separate, per-unit teacher step.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const userId = await requireCurriculumTeacher(params.id);
  if (userId instanceof Response) return userId;
  const limited = tooManyRequests(`curriculum-confirm:${userId}`, 10);
  if (limited) return limited;
  const body = await readJsonBody(req);
  if (body instanceof Response) return body;
  const parsed = envelope.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ error: "Run the preview before confirming." }, { status: 400 });
  }
  const { token, ...request } = parsed.data;
  try {
    return NextResponse.json({ result: await confirmPlacement(userId, request, token) });
  } catch (error) {
    return curriculumErrorResponse(error);
  }
}
