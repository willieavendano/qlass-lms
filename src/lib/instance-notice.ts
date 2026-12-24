import { z } from "zod";
import { prisma } from "@/lib/db";

/**
 * The only SystemSettings fields that may reach the public privacy page or a
 * class page. The same row holds an encrypted AI key and mail settings.
 */
export const NOTICE_SELECT = {
  alphaMode: true,
  privacyContactName: true,
  privacyContactEmail: true,
} as const;

export type InstanceNotice = {
  alphaMode: boolean;
  privacyContactName: string | null;
  privacyContactEmail: string | null;
};

/** An instance with no settings row is treated as alpha with no contact. */
export async function getInstanceNotice(): Promise<InstanceNotice> {
  const row = await prisma.systemSettings.findUnique({
    where: { id: "default" },
    select: NOTICE_SELECT,
  });
  return row ?? { alphaMode: true, privacyContactName: null, privacyContactEmail: null };
}

const blankToNull = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? null : value;

export const noticeSchema = z
  .object({
    alphaMode: z.boolean(),
    privacyContactName: z.preprocess(blankToNull, z.string().trim().max(100).nullable()),
    privacyContactEmail: z.preprocess(blankToNull, z.string().trim().email().max(254).nullable()),
  })
  .partial()
  .strict()
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: "Provide at least one setting",
  });

export async function saveInstanceNotice(data: z.infer<typeof noticeSchema>): Promise<InstanceNotice> {
  return prisma.systemSettings.upsert({
    where: { id: "default" },
    create: { id: "default", ...data },
    update: data,
    select: NOTICE_SELECT,
  });
}
