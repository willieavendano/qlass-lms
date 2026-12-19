import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { requireTeacherInClass } from "@/lib/permissions";
import { rateLimit } from "@/lib/ratelimit";
import { CURRICULUM_LIMITS } from "@/lib/curriculum";
import { CurriculumRequestError } from "@/lib/curriculum-placement";

/**
 * Every curriculum endpoint is teacher-only. Returns the signed-in teacher's
 * id, or the 401/403 response to send instead.
 */
export async function requireCurriculumTeacher(classId: string): Promise<string | Response> {
  const session = await requireSession();
  if (session instanceof Response) return session;
  if (!(await requireTeacherInClass(session.user.id, classId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return session.user.id;
}

export function tooManyRequests(key: string, limit: number): Response | null {
  const result = rateLimit(key, { limit, windowMs: 60_000 });
  if (result.ok) return null;
  return NextResponse.json(
    { error: "Too many requests. Wait a moment and try again." },
    { status: 429, headers: { "Retry-After": String(Math.ceil(result.retryAfterMs / 1000)) } }
  );
}

// Room for the document plus the section list around it.
const MAX_BODY_CHARS = CURRICULUM_LIMITS.documentChars + 100_000;

/** Read a size-capped JSON body. Returns the value, or the 400/413 response. */
export async function readJsonBody(req: Request): Promise<{ value: unknown } | Response> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_CHARS * 4) {
    return NextResponse.json({ error: "The request is too large." }, { status: 413 });
  }
  const text = await req.text().catch(() => null);
  if (text === null) return NextResponse.json({ error: "Could not read the request." }, { status: 400 });
  if (text.length > MAX_BODY_CHARS) {
    return NextResponse.json({ error: "The request is too large." }, { status: 413 });
  }
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
}

export function curriculumErrorResponse(error: unknown): Response {
  if (error instanceof CurriculumRequestError) {
    return NextResponse.json(
      { error: error.message, ...(error.issues ? { issues: error.issues } : {}) },
      { status: error.status }
    );
  }
  console.error("[curriculum] request failed");
  return NextResponse.json({ error: "The curriculum request failed. Preview again to check which sections were saved." }, { status: 500 });
}
