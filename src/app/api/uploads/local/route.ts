import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requireClassAccess } from "@/lib/permissions";
import { saveLocalFile, readLocalFile } from "@/lib/storage";
import {
  attachmentClassId,
  canDownloadAttachment,
  canUploadToAttachment,
  MAX_UPLOAD_BYTES,
  resolveSafeLocalUploadPath,
  safeContentDisposition,
} from "@/lib/upload-access";

function getUploadDir() {
  return process.env.UPLOAD_DIR ?? "./uploads";
}

export async function PUT(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key");
  if (!key || !resolveSafeLocalUploadPath(getUploadDir(), key)) {
    return NextResponse.json({ error: "Invalid key" }, { status: 400 });
  }

  const attachments = await prisma.attachment.findMany({
    where: { storageKey: key },
    select: {
      id: true,
      uploaderId: true,
      postId: true,
      submissionId: true,
    },
    take: 2,
  });
  if (attachments.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (
    attachments.length > 1 ||
    !canUploadToAttachment(attachments[0], session.user.id)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const buffer = Buffer.from(await req.arrayBuffer());
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "File too large" }, { status: 413 });
  }

  await saveLocalFile(key, buffer);
  return NextResponse.json({ ok: true });
}

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key");
  if (!key || !resolveSafeLocalUploadPath(getUploadDir(), key)) {
    return NextResponse.json({ error: "Invalid key" }, { status: 400 });
  }

  const attachments = await prisma.attachment.findMany({
    where: { storageKey: key },
    select: {
      id: true,
      fileName: true,
      uploaderId: true,
      postId: true,
      submissionId: true,
      post: {
        select: {
          classId: true,
          status: true,
        },
      },
      submission: {
        select: {
          studentId: true,
          assignment: {
            select: {
              post: {
                select: {
                  classId: true,
                  status: true,
                },
              },
            },
          },
        },
      },
    },
    take: 2,
  });
  if (attachments.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (attachments.length > 1) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const attachment = attachments[0];
  const classId = attachmentClassId(attachment);
  const membership = classId
    ? await requireClassAccess(session.user.id, classId)
    : null;

  if (!canDownloadAttachment(attachment, session.user.id, membership?.role ?? null)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let buffer: Buffer;
  try {
    buffer = await readLocalFile(key);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    throw err;
  }

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": safeContentDisposition(attachment.fileName),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
