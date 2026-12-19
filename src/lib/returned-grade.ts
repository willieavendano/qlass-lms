import type { Prisma } from "@prisma/client";
import { z } from "zod";

const snapshotSchema = z.object({
  points: z.number().nullable(),
  maxPoints: z.number().nullable(),
  feedback: z.string().nullable(),
});

export const returnedGradeSelect = {
  returnedAt: true,
  returnedSnapshot: true,
} satisfies Prisma.GradeSelect;

export function readReturnedGrade(
  grade: { returnedAt: Date | null; returnedSnapshot: Prisma.JsonValue } | null
) {
  if (!grade?.returnedAt) return null;
  const parsed = snapshotSchema.safeParse(grade.returnedSnapshot);
  return parsed.success ? parsed.data : null;
}
