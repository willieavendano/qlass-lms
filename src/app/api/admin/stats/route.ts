import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { authErrorResponse, requireAdmin } from "@/lib/auth";

export async function GET() {
  try {
    await requireAdmin();
  } catch (e) {
    return authErrorResponse(e);
  }
  const [users, classes, posts, submissions] = await Promise.all([
    prisma.user.count(),
    prisma.class.count(),
    prisma.post.count(),
    prisma.submission.count(),
  ]);
  return NextResponse.json({
    stats: { users, classes, posts, submissions },
  });
}
