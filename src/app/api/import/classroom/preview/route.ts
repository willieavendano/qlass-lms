import { NextResponse } from "next/server";
import { z } from "zod";
import { getSource, importOptionsSchema, previewImport } from "@/lib/classroom-import";
import { importErrorResponse, limitImports, requireImporter } from "../guard";

export const maxDuration = 300;

const schema = z.object({
  courseIds: z.array(z.string().min(1).max(100)).min(1).max(20),
  options: importOptionsSchema.default({}),
});

/** Dry run: reports what importing the selected courses would do. Writes nothing. */
export async function POST(req: Request) {
  const userId = await requireImporter();
  if (userId instanceof Response) return userId;
  const limited = limitImports("preview", userId, 20);
  if (limited) return limited;
  try {
    const { courseIds, options } = schema.parse(await req.json());
    const source = await getSource(userId);
    const courses = await previewImport(userId, Array.from(new Set(courseIds)), options, source);
    return NextResponse.json({ courses });
  } catch (error) {
    return importErrorResponse(error);
  }
}
