import { ClassRole, PostStatus, PostType, Prisma } from "@prisma/client";
import { isTeacherRole } from "@/lib/permissions";

export function canAccessClassSettings(role: ClassRole): boolean {
  return isTeacherRole(role);
}

const categoryPublicSelect = {
  id: true,
  classId: true,
  name: true,
  order: true,
} satisfies Prisma.AssignmentCategorySelect;

const classBaseSelect = {
  id: true,
  name: true,
  section: true,
  description: true,
  bannerColor: true,
  bannerImageKey: true,
  archived: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ClassSelect;

/**
 * Role-scoped Prisma `select` for `GET /api/classes/[id]`.
 *
 * - Teachers (`OWNER`, `TEACHER`) receive classroom settings (`joinCode`,
 *   `joinPermission`, `notificationsOn`, `ownerId`) and full counts.
 * - Students receive safe display fields, categories, and counts scoped to
 *   released (`PUBLISHED`) posts and non-guardian members.
 * - Guardians receive only basic banner/display fields (no join code, no
 *   settings, no roster/post counts).
 */
export function classDetailSelectForRole(role: ClassRole): Prisma.ClassSelect {
  if (isTeacherRole(role)) {
    return {
      ...classBaseSelect,
      joinCode: true,
      joinPermission: true,
      notificationsOn: true,
      ownerId: true,
      categories: {
        orderBy: { order: "asc" },
        select: categoryPublicSelect,
      },
      _count: { select: { memberships: true, posts: true } },
    };
  }

  if (role === ClassRole.STUDENT) {
    return {
      ...classBaseSelect,
      categories: {
        // Topic names can give away hidden classwork.
        where: { posts: { some: { status: PostStatus.PUBLISHED } } },
        orderBy: { order: "asc" },
        select: categoryPublicSelect,
      },
      _count: {
        select: {
          memberships: {
            where: {
              role: {
                in: [ClassRole.OWNER, ClassRole.TEACHER, ClassRole.STUDENT],
              },
            },
          },
          posts: {
            where: { status: PostStatus.PUBLISHED },
          },
        },
      },
    };
  }

  return { ...classBaseSelect };
}

/**
 * Which class roles appear in `GET /api/classes/[id]/members` for a viewer.
 *
 * - Teachers see everyone in the class.
 * - Students see teachers and classmates (not guardian accounts).
 * - Guardians see teachers only (no student roster without guardian-student scoping).
 */
export function visibleRosterRoles(viewerRole: ClassRole): ClassRole[] {
  if (isTeacherRole(viewerRole)) {
    return [
      ClassRole.OWNER,
      ClassRole.TEACHER,
      ClassRole.STUDENT,
      ClassRole.GUARDIAN,
    ];
  }
  if (viewerRole === ClassRole.STUDENT) {
    return [ClassRole.OWNER, ClassRole.TEACHER, ClassRole.STUDENT];
  }
  return [ClassRole.OWNER, ClassRole.TEACHER];
}

/**
 * Role-scoped Prisma `select` for `GET /api/classes/[id]/members`.
 * Non-teachers never receive emails, moderation (`muted`), enrollment dates
 * (`joinedAt`), or membership IDs.
 */
export function rosterSelectForRole(
  viewerRole: ClassRole
): Prisma.ClassMembershipSelect {
  if (isTeacherRole(viewerRole)) {
    return {
      id: true,
      role: true,
      muted: true,
      joinedAt: true,
      user: {
        select: { id: true, name: true, email: true, image: true },
      },
    };
  }
  return {
    role: true,
    user: {
      select: { id: true, name: true, image: true },
    },
  };
}

export function rosterOrderByForRole(
  viewerRole: ClassRole
): Prisma.ClassMembershipOrderByWithRelationInput[] {
  if (isTeacherRole(viewerRole)) {
    return [{ role: "asc" }, { joinedAt: "asc" }];
  }
  // Avoid leaking enrollment order to non-teachers.
  return [{ role: "asc" }, { user: { name: "asc" } }, { user: { id: "asc" } }];
}

/**
 * Stream post statuses visible to `viewerRole`.
 *
 * - Teachers see `PUBLISHED`, plus `DRAFT` when `includeDrafts` is requested.
 * - Students see `PUBLISHED` only (never drafts/archived, regardless of query).
 * - Guardians have no stream access until guardian-student scoping exists.
 */
export function visibleStreamStatuses(
  viewerRole: ClassRole,
  includeDrafts = false
): PostStatus[] {
  if (isTeacherRole(viewerRole)) {
    return includeDrafts
      ? [PostStatus.PUBLISHED, PostStatus.DRAFT]
      : [PostStatus.PUBLISHED];
  }
  if (viewerRole === ClassRole.STUDENT) {
    return [PostStatus.PUBLISHED];
  }
  return [];
}

export const STREAM_POST_TYPES: PostType[] = [
  PostType.ANNOUNCEMENT,
  PostType.MATERIAL,
];

export function streamNotificationRoles(): ClassRole[] {
  return [ClassRole.OWNER, ClassRole.TEACHER, ClassRole.STUDENT];
}

export function parseStreamLimit(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "20", 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 20;
  return Math.min(parsed, 50);
}

/**
 * Safe projection for stream posts — excludes deleted comments from `_count`,
 * internal Google sync IDs, and raw attachment `storageKey` / `uploaderId`.
 */
export const streamPostSelect = {
  id: true,
  classId: true,
  type: true,
  status: true,
  title: true,
  content: true,
  dueDate: true,
  points: true,
  youtubeUrl: true,
  linkUrl: true,
  aiGenerated: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  author: { select: { id: true, name: true, image: true } },
  attachments: {
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
    },
  },
  _count: {
    select: {
      comments: { where: { deleted: false } },
    },
  },
} satisfies Prisma.PostSelect;

/**
 * Class membership roles eligible to see upcoming assignments on the dashboard.
 * Guardians are excluded until linked-student scoping exists.
 */
export function upcomingEligibleRoles(): ClassRole[] {
  return [ClassRole.OWNER, ClassRole.TEACHER, ClassRole.STUDENT];
}
