import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import { createUploadUrl } from "@/lib/storage";
import { MAX_UPLOAD_BYTES, sanitizeUploadFileName } from "@/lib/upload-access";

const schema = z.object({
  fileName: z.string().min(1).max(255),
  mimeType: z.string().trim().min(1).max(255),
  size: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
});

export async function POST(req: Request) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  try {
    const data = schema.parse(await req.json());
    const safeFileName = sanitizeUploadFileName(data.fileName);
    if (!safeFileName) {
      return NextResponse.json({ error: "Invalid file name" }, { status: 400 });
    }
    const { uploadUrl, storageKey } = await createUploadUrl(
      safeFileName,
      data.mimeType
    );
    const attachment = await prisma.attachment.create({
      data: {
        fileName: safeFileName,
        mimeType: data.mimeType,
        size: data.size,
        storageKey,
        uploaderId: session.user.id,
      },
    });
    return NextResponse.json({ uploadUrl, attachment });
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError) {
      return NextResponse.json(
        { error: e instanceof z.ZodError ? e.errors : "Invalid JSON body" },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Upload sign failed" }, { status: 500 });
  }
}
