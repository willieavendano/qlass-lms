import { ClassRole, PostStatus, SubmissionStatus } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { DEFAULT_OPTIONS } from "@/lib/classroom-import-types";
import {
  BLOCKED_REASON,
  decideSubmission,
  matchPerson,
  MISMATCH_REASON,
  planCourse,
  UNVERIFIED_REASON,
  type Existing,
} from "@/lib/classroom-plan";
import type { CourseSnapshot, SnapshotSubmission } from "@/lib/classroom-source";

const TEACHER = "teacher";
const DUE = "2027-01-05T14:00:00.000Z";

const submission: SnapshotSubmission = {
  id: "s1",
  googleUserId: "g1",
  turnedIn: true,
  turnedInAt: "2027-01-04T10:00:00.000Z",
  grade: 9,
  files: [{ id: "sf1", name: "essay" }],
};

const snapshot: CourseSnapshot = {
  id: "course",
  name: "Physics",
  section: null,
  description: null,
  selfGoogleId: "g-self",
  topics: [{ id: "t1", name: "Motion" }],
  people: [
    { googleUserId: "g-self", email: "other-address@example.invalid", name: null, image: null, role: "TEACHER" },
    { googleUserId: "g1", email: "a@example.invalid", name: null, image: null, role: "STUDENT" },
    { googleUserId: "g2", email: null, name: null, image: null, role: "STUDENT" },
  ],
  work: [
    {
      id: "w1", title: "Lab", description: "Do it", topicId: "t1", dueDate: DUE, points: 10, linkUrl: null,
      youtubeUrl: null, createdAt: null, extraLinks: 0, files: [{ id: "f1", name: "sheet" }],
      submissions: [submission], submissionsError: null,
    },
  ],
  announcements: [
    { id: "a1", text: "Hello", linkUrl: null, youtubeUrl: null, createdAt: null, extraLinks: 0, files: [] },
  ],
};

const nothing: Existing = { userId: TEACHER, klass: null, users: [], posts: [] };

/** What Qlass holds after `snapshot` was imported once. */
function imported(): Existing {
  const post = { classId: "class", status: PostStatus.DRAFT, linkUrl: null, youtubeUrl: null };
  return {
    userId: TEACHER,
    klass: {
      id: "class",
      categories: [{ id: "cat", googleTopicId: "t1" }],
      memberships: [
        { userId: TEACHER, role: ClassRole.OWNER },
        { userId: "u1", role: ClassRole.STUDENT },
      ],
    },
    users: [{ id: "u1", email: "a@example.invalid", googleUserId: "g1", googleLogins: [], unclaimed: true }],
    posts: [
      {
        ...post, id: "p1", title: "Lab", content: "Do it", dueDate: new Date(DUE), points: 10,
        googleCourseWorkId: "w1", googleAnnouncementId: null, category: { googleTopicId: "t1" },
        attachments: [{ driveFileId: "f1" }],
        assignment: {
          id: "as1",
          submissions: [
            {
              id: "sub1", studentId: "u1", status: SubmissionStatus.GRADED, turnedInAt: new Date(submission.turnedInAt!),
              textResponse: null, linkUrl: null, googleSubmissionId: "s1", grade: { id: "gr1" },
              attachments: [{ driveFileId: "sf1" }],
            },
          ],
        },
      },
      {
        ...post, id: "p2", title: "Hello", content: "Hello", dueDate: null, points: null, googleCourseWorkId: null,
        googleAnnouncementId: "a1", category: null, attachments: [], assignment: null,
      },
    ],
  };
}

const total = (plan: ReturnType<typeof planCourse>, key: "created" | "updated" | "skipped") =>
  Object.values(plan.counts).reduce((n, tally) => n + tally[key], 0);

describe("dry-run plan", () => {
  it("counts everything as new for a course Qlass has not seen", () => {
    const plan = planCourse(snapshot, nothing, DEFAULT_OPTIONS);
    expect(plan.counts).toMatchObject({
      topics: { created: 1 },
      teachers: { created: 0 }, // the importer is not added a second time
      students: { created: 1, skipped: 1 },
      assignments: { created: 1 },
      announcements: { created: 1 },
      submissions: { created: 1 },
      grades: { created: 1 },
      attachments: { created: 2 },
    });
    expect(plan.warnings.join()).toMatch(/did not share an email address for 1 person/);
  });

  it("creates and updates nothing when the same course is planned again", () => {
    const plan = planCourse(snapshot, imported(), DEFAULT_OPTIONS);
    expect(total(plan, "created")).toBe(0);
    expect(total(plan, "updated")).toBe(0);
    expect(total(plan, "skipped")).toBe(9);
  });

  it("refreshes a draft that changed in Classroom but never a released post", () => {
    const changed = structuredClone(snapshot);
    changed.work[0].title = "Lab 2";
    changed.work[0].files.push({ id: "f2", name: "new" });
    const existing = imported();
    expect(planCourse(changed, existing, DEFAULT_OPTIONS).work[0]).toMatchObject({
      action: "update",
      files: [{ action: "skip" }, { action: "create" }],
    });
    existing.posts[0].status = PostStatus.PUBLISHED;
    const released = planCourse(changed, existing, DEFAULT_OPTIONS).work[0];
    expect(released.action).toBe("skip");
    expect(released.files[1]).toMatchObject({ action: "skip", reason: expect.stringMatching(/released/) });
  });

  it("matches people by Google id first and keeps the role they already have", () => {
    const existing = imported();
    existing.users[0].email = "renamed@example.invalid";
    existing.klass!.memberships[1].role = ClassRole.TEACHER;
    const plan = planCourse(snapshot, existing, DEFAULT_OPTIONS);
    expect(plan.people[0]).toMatchObject({ action: "skip", userId: "u1" });
    // They are not a student here, so their submission is not brought over.
    expect(plan.work[0].submissions).toHaveLength(0);
  });

  it("blocks a class the caller does not teach", () => {
    for (const role of [ClassRole.STUDENT, ClassRole.GUARDIAN, null]) {
      const existing = imported();
      if (role) existing.klass!.memberships[0].role = role;
      else existing.klass!.memberships.shift();
      expect(planCourse(snapshot, existing, DEFAULT_OPTIONS).blocked).toBe(BLOCKED_REASON);
    }
  });

  it("never plans to overwrite a post in another class", () => {
    const existing = imported();
    existing.posts[0].classId = "someone-elses";
    const plan = planCourse(snapshot, existing, DEFAULT_OPTIONS);
    expect(plan.work[0]).toMatchObject({ conflict: true, postId: null, submissions: [] });
    expect(plan.counts.assignments.failed).toBe(1);
  });

  it("changes the token with the course or options, but not with new hand-ins", () => {
    const token = planCourse(snapshot, nothing, DEFAULT_OPTIONS).token;
    expect(planCourse(structuredClone(snapshot), nothing, DEFAULT_OPTIONS).token).toBe(token);
    const handedIn = structuredClone(snapshot);
    handedIn.work[0].submissions = [];
    expect(planCourse(handedIn, nothing, DEFAULT_OPTIONS).token).toBe(token);
    const renamed = structuredClone(snapshot);
    renamed.work[0].title = "Other";
    expect(planCourse(renamed, nothing, DEFAULT_OPTIONS).token).not.toBe(token);
    expect(planCourse(snapshot, nothing, { ...DEFAULT_OPTIONS, importGrades: false }).token).not.toBe(token);
    expect(planCourse(snapshot, imported(), DEFAULT_OPTIONS).token).not.toBe(token);
  });
});

describe("matching a roster person to an account", () => {
  const person = { googleUserId: "g1", email: "a@example.invalid" };
  const account = { id: "u", email: "a@example.invalid", googleUserId: null, googleLogins: [] as string[], unclaimed: false };

  it.each([
    ["nobody", [], { userId: null, problem: null }],
    ["a Google sign-in, whatever its email", [{ ...account, email: "b@example.invalid", googleLogins: ["g1"] }], { userId: "u", problem: null }],
    ["an unclaimed placeholder", [{ ...account, unclaimed: true }], { userId: "u", problem: null }],
    ["a password account", [account], { userId: null, problem: UNVERIFIED_REASON }],
    ["a password account stamped by an old import", [{ ...account, googleUserId: "g1" }], { userId: null, problem: UNVERIFIED_REASON }],
    ["another Google sign-in", [{ ...account, googleLogins: ["g9"] }], { userId: null, problem: MISMATCH_REASON }],
    ["another person's placeholder", [{ ...account, googleUserId: "g9", unclaimed: true }], { userId: null, problem: MISMATCH_REASON }],
  ])("%s", (_name, accounts, expected) => {
    expect(matchPerson(person, accounts)).toEqual(expected);
  });
});

describe("submissions", () => {
  const row = {
    id: "sub1", status: SubmissionStatus.TURNED_IN as SubmissionStatus, turnedInAt: new Date(submission.turnedInAt!),
    textResponse: null as string | null, linkUrl: null, googleSubmissionId: "s1" as string | null,
    grade: null as { id: string } | null,
  };

  it("imports a returned Classroom grade as graded, not returned", () => {
    expect(decideSubmission(null, submission, true, false)).toEqual({
      status: "GRADED", grade: 9, action: "create", gradeAction: "create",
    });
    expect(decideSubmission(null, submission, false, false)).toMatchObject({ status: "TURNED_IN", gradeAction: null });
  });

  it("adds a grade that arrived since, once", () => {
    expect(decideSubmission(row, submission, true, false)).toMatchObject({ action: "update", gradeAction: "create" });
    expect(decideSubmission({ ...row, status: "GRADED", grade: { id: "g" } }, submission, true, false)).toMatchObject({
      action: "skip", gradeAction: "skip",
    });
  });

  it("never touches existing work once the assignment is released", () => {
    for (const status of [SubmissionStatus.ASSIGNED, SubmissionStatus.TURNED_IN]) {
      expect(decideSubmission({ ...row, status, turnedInAt: null }, submission, true, true)).toMatchObject({
        action: "skip", gradeAction: "skip",
      });
    }
    expect(decideSubmission(null, submission, true, true)).toMatchObject({ action: "create" });
  });

  it("leaves work done in Qlass alone", () => {
    for (const local of [{ googleSubmissionId: null }, { textResponse: "typed here" }, { status: SubmissionStatus.RETURNED }]) {
      expect(decideSubmission({ ...row, ...local }, submission, true, false)).toMatchObject({ action: "skip", gradeAction: "skip" });
    }
  });
});
