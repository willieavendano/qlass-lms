import { ClassRole, PostStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  canAccessClassSettings,
  classDetailSelectForRole,
  parseStreamLimit,
  rosterOrderByForRole,
  rosterSelectForRole,
  streamNotificationRoles,
  streamPostSelect,
  upcomingEligibleRoles,
  visibleRosterRoles,
  visibleStreamStatuses,
} from "./class-privacy";

describe("classDetailSelectForRole", () => {
  it("grants teacher-only settings fields only to OWNER and TEACHER", () => {
    for (const role of [ClassRole.OWNER, ClassRole.TEACHER]) {
      expect(canAccessClassSettings(role)).toBe(true);
      const select = classDetailSelectForRole(role);
      expect(select.joinCode).toBe(true);
      expect(select.joinPermission).toBe(true);
      expect(select.notificationsOn).toBe(true);
      expect(select.ownerId).toBe(true);
      expect(select._count).toEqual({
        select: { memberships: true, posts: true },
      });
    }
  });

  it("suppresses joinCode, teacher settings, and draft counts for STUDENT", () => {
    expect(canAccessClassSettings(ClassRole.STUDENT)).toBe(false);
    const select = classDetailSelectForRole(ClassRole.STUDENT);
    expect(select.joinCode).toBeUndefined();
    expect(select.joinPermission).toBeUndefined();
    expect(select.notificationsOn).toBeUndefined();
    expect(select.ownerId).toBeUndefined();
    expect(select.googleCourseId).toBeUndefined();
    expect(select._count).toEqual({
      select: {
        memberships: {
          where: {
            role: {
              in: [ClassRole.OWNER, ClassRole.TEACHER, ClassRole.STUDENT],
            },
          },
        },
        posts: { where: { status: PostStatus.PUBLISHED } },
      },
    });
  });

  it("suppresses joinCode, settings, categories, and counts for GUARDIAN", () => {
    expect(canAccessClassSettings(ClassRole.GUARDIAN)).toBe(false);
    const select = classDetailSelectForRole(ClassRole.GUARDIAN);
    expect(select.joinCode).toBeUndefined();
    expect(select.joinPermission).toBeUndefined();
    expect(select.notificationsOn).toBeUndefined();
    expect(select.ownerId).toBeUndefined();
    expect(select.categories).toBeUndefined();
    expect(select._count).toBeUndefined();
    expect(select.name).toBe(true);
    expect(select.bannerColor).toBe(true);
  });
});

describe("roster privacy helpers", () => {
  it("scopes visible roles by viewer role", () => {
    expect(visibleRosterRoles(ClassRole.OWNER)).toEqual([
      ClassRole.OWNER,
      ClassRole.TEACHER,
      ClassRole.STUDENT,
      ClassRole.GUARDIAN,
    ]);
    expect(visibleRosterRoles(ClassRole.TEACHER)).toEqual([
      ClassRole.OWNER,
      ClassRole.TEACHER,
      ClassRole.STUDENT,
      ClassRole.GUARDIAN,
    ]);
    expect(visibleRosterRoles(ClassRole.STUDENT)).toEqual([
      ClassRole.OWNER,
      ClassRole.TEACHER,
      ClassRole.STUDENT,
    ]);
    expect(visibleRosterRoles(ClassRole.GUARDIAN)).toEqual([
      ClassRole.OWNER,
      ClassRole.TEACHER,
    ]);
  });

  it("suppresses email, muted, joinedAt, and membership id for non-teachers", () => {
    for (const role of [ClassRole.STUDENT, ClassRole.GUARDIAN]) {
      const select = rosterSelectForRole(role);
      expect(select.id).toBeUndefined();
      expect(select.muted).toBeUndefined();
      expect(select.joinedAt).toBeUndefined();
      expect(select.role).toBe(true);
      expect(select.user).toEqual({
        select: { id: true, name: true, image: true },
      });
      // Non-teacher ordering does not expose joinedAt order.
      expect(rosterOrderByForRole(role)).not.toContainEqual({
        joinedAt: "asc",
      });
    }
  });

  it("includes email and management fields for teachers", () => {
    for (const role of [ClassRole.OWNER, ClassRole.TEACHER]) {
      const select = rosterSelectForRole(role);
      expect(select.id).toBe(true);
      expect(select.muted).toBe(true);
      expect(select.joinedAt).toBe(true);
      expect(select.user).toEqual({
        select: { id: true, name: true, email: true, image: true },
      });
    }
  });
});

describe("stream and dashboard privacy helpers", () => {
  it("never returns DRAFT or ARCHIVED stream statuses to non-teachers", () => {
    expect(visibleStreamStatuses(ClassRole.STUDENT, false)).toEqual([
      PostStatus.PUBLISHED,
    ]);
    expect(visibleStreamStatuses(ClassRole.STUDENT, true)).toEqual([
      PostStatus.PUBLISHED,
    ]);
    expect(visibleStreamStatuses(ClassRole.GUARDIAN, false)).toEqual([]);
    expect(visibleStreamStatuses(ClassRole.GUARDIAN, true)).toEqual([]);
  });

  it("allows teachers to opt into DRAFT stream posts while defaulting to PUBLISHED", () => {
    for (const role of [ClassRole.OWNER, ClassRole.TEACHER]) {
      expect(visibleStreamStatuses(role, false)).toEqual([PostStatus.PUBLISHED]);
      expect(visibleStreamStatuses(role, true)).toEqual([
        PostStatus.PUBLISHED,
        PostStatus.DRAFT,
      ]);
    }
  });

  it("excludes guardians from stream notifications and dashboard upcoming roles", () => {
    expect(streamNotificationRoles()).not.toContain(ClassRole.GUARDIAN);
    expect(upcomingEligibleRoles()).not.toContain(ClassRole.GUARDIAN);
    expect(upcomingEligibleRoles()).toEqual([
      ClassRole.OWNER,
      ClassRole.TEACHER,
      ClassRole.STUDENT,
    ]);
  });

  it("clamps stream limit safely", () => {
    expect(parseStreamLimit(null)).toBe(20);
    expect(parseStreamLimit("abc")).toBe(20);
    expect(parseStreamLimit("-5")).toBe(20);
    expect(parseStreamLimit("0")).toBe(20);
    expect(parseStreamLimit("15")).toBe(15);
    expect(parseStreamLimit("500")).toBe(50);
  });

  it("excludes deleted comments and raw attachment storageKey from streamPostSelect", () => {
    expect(streamPostSelect._count).toEqual({
      select: { comments: { where: { deleted: false } } },
    });
    expect(
      (streamPostSelect.attachments.select as Record<string, unknown>).storageKey
    ).toBeUndefined();
  });
});
