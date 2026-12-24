import { NextResponse } from "next/server";
import { z } from "zod";
import { getSource, importOptionsSchema, startImport } from "@/lib/classroom-import";
import { truncateText } from "@/lib/upload-access";
import { importErrorResponse, limitImports, requireImporter } from "../guard";

export const maxDuration = 300;

const schema = z.object({
  courses: z
    .array(
      z.object({
        courseId: z.string().min(1).max(100),
        /** Shown in the log if the course cannot be read again. */
        name: z.string().trim().min(1).max(5000).transform((name) => truncateText(name, 200)),
        token: z.string().regex(/^[a-f0-9]{64}$/),
      })
    )
    .min(1)
    .max(20)
    .refine((courses) => new Set(courses.map((c) => c.courseId)).size === courses.length),
  options: importOptionsSchema.default({}),
});

/**
 * Import previewed courses as private drafts. Each course needs the token from
 * its preview; one that changed since is reported and left unwritten.
 */
export async function POST(req: Request) {
  const userId = await requireImporter();
  if (userId instanceof Response) return userId;
  const limited = limitImports("import", userId, 10);
  if (limited) return limited;
  try {
    const { courses, options } = schema.parse(await req.json());
    const source = await getSource(userId);
    return NextResponse.json({ run: await startImport(userId, courses, options, source) });
  } catch (error) {
    return importErrorResponse(error);
  }
}
