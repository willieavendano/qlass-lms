import { NextResponse } from "next/server";
import { z } from "zod";
import { ClassRole, NotificationType, PostStatus, PostType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth";
import {
  parseStreamLimit,
  STREAM_POST_TYPES,
  streamNotificationRoles,
  streamPostSelect,
  visibleStreamStatuses,
} from "@/lib/class-privacy";
import { requireClassAccess } from "@/lib/permissions";
import { notifyUsers } from "@/lib/notify";

const optionalHttpUrl = z
  .preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z
      .string()
      .url()
      .refine(
        (u) => {
          try {
            const parsed = new URL(u);
            return parsed.protocol === "http:" || parsed.protocol === "https:";
          } catch {
            return false;
          }
        },
        { message: "URL must use http or https" }
      )
      .optional()
  );

const createStreamPostSchema = z.object({
  type: z
    .enum([PostType.ANNOUNCEMENT, PostType.MATERIAL])
    .default(PostType.ANNOUNCEMENT),
  title: z.string().trim().min(1).max(200),
  content: z.string().max(10000).optional().nullable(),
  linkUrl: optionalHttpUrl,
  youtubeUrl: optionalHttpUrl,
  publish: z.boolean().default(false),
});

export async function GET(
  req: Request,
  { params }: { params: { id: string } }
) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const membership = await requireClassAccess(session.user.id, params.id);
  if (!membership) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const rawIncludeDrafts = searchParams.get("includeDrafts");
  const includeDraftsRequested =
    rawIncludeDrafts === "1" || rawIncludeDrafts === "true";

  // `drafts=only` lists hidden posts by themselves; students get a 403.
  const onlyDrafts = searchParams.get("drafts") === "only";
  const statuses = visibleStreamStatuses(
    membership.role,
    includeDraftsRequested || onlyDrafts
  ).filter((status) => !onlyDrafts || status === PostStatus.DRAFT);
  if (!statuses.length) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const rawCursor = searchParams.get("cursor")?.trim();
  const cursor = rawCursor ? rawCursor : null;
  const limit = parseStreamLimit(searchParams.get("limit"));
  const includesDrafts = statuses.includes(PostStatus.DRAFT);

  const posts = await prisma.post.findMany({
    where: {
      classId: params.id,
      status: { in: statuses },
      type: { in: STREAM_POST_TYPES },
    },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    orderBy: includesDrafts
      ? [{ publishedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }]
      : [{ publishedAt: "desc" }, { id: "desc" }],
    select: streamPostSelect,
  });

  let nextCursor: string | null = null;
  if (posts.length > limit) {
    posts.pop();
    // The next page starts after this post, so it must be the last one shown.
    nextCursor = posts[posts.length - 1].id;
  }

  return NextResponse.json({ posts, nextCursor });
}

export async function POST(
  req: Request,
  { params }: { params: { id: string } }
) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const membership = await requireClassAccess(session.user.id, params.id, [
    ClassRole.OWNER,
    ClassRole.TEACHER,
  ]);
  if (!membership) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  let data: z.infer<typeof createStreamPostSchema>;
  try {
    data = createStreamPostSchema.parse(body);
  } catch (e) {
    if (e instanceof z.ZodError) {
      return NextResponse.json({ error: e.errors }, { status: 400 });
    }
    throw e;
  }

  const post = await prisma.post.create({
    data: {
      classId: params.id,
      authorId: session.user.id,
      type: data.type,
      status: data.publish ? PostStatus.PUBLISHED : PostStatus.DRAFT,
      title: data.title,
      content: data.content ?? null,
      linkUrl: data.linkUrl,
      youtubeUrl: data.youtubeUrl,
      publishedAt: data.publish ? new Date() : null,
    },
    select: streamPostSelect,
  });

  if (data.publish) {
    const members = await prisma.classMembership.findMany({
      where: {
        classId: params.id,
        userId: { not: session.user.id },
        role: { in: streamNotificationRoles() },
      },
      select: { userId: true },
    });
    await notifyUsers(
      members.map((m) => m.userId),
      {
        type: NotificationType.ANNOUNCEMENT,
        title: `New announcement in class`,
        body: post.title,
        link: `/class/${params.id}/stream`,
      }
    );
  }

  return NextResponse.json({ post }, { status: 201 });
}
