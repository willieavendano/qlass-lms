/**
 * The dry run: compare a course snapshot with what Qlass already holds and
 * decide, item by item, what an import would do. Reads only.
 *
 * The rules, in one place:
 *  - Everything new arrives private: posts as drafts, grades not returned.
 *  - A draft from an earlier import is refreshed when Classroom changed.
 *  - Anything students can already see, or that was worked on in Qlass, is
 *    left alone: released posts, graded or locally edited submissions, grades,
 *    class details, topic names, and every existing person and class role.
 *  - An account someone else could have registered under a person's email is
 *    not that person. See matchPerson.
 */
import { ClassRole, PostStatus, SubmissionStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hashOf } from "@/lib/curriculum-placement";
import { isTeacherRole } from "@/lib/permissions";
import { truncateText } from "@/lib/upload-access";
import {
  emptyImportCounts,
  type CountKind,
  type ImportCounts,
  type ImportOptions,
} from "@/lib/classroom-import-types";
import type {
  CourseSnapshot,
  SnapshotAnnouncement,
  SnapshotFile,
  SnapshotPerson,
  SnapshotSubmission,
  SnapshotWork,
} from "@/lib/classroom-source";

export type Action = "create" | "update" | "skip";

const submissionSelect = {
  id: true,
  studentId: true,
  status: true,
  turnedInAt: true,
  textResponse: true,
  linkUrl: true,
  googleSubmissionId: true,
  grade: { select: { id: true } },
  attachments: { select: { driveFileId: true } },
} as const;

export type RosterAccount = {
  id: string;
  email: string;
  googleUserId: string | null;
  /** Google accounts this person has signed in with. */
  googleLogins: string[];
  /** No password and no sign-in: a placeholder an earlier import created. */
  unclaimed: boolean;
};

export async function loadAccounts(
  client: Prisma.TransactionClient,
  googleIds: string[],
  emails: string[]
): Promise<RosterAccount[]> {
  const rows = await client.user.findMany({
    where: {
      OR: [
        { googleUserId: { in: googleIds } },
        { email: { in: emails } },
        { accounts: { some: { provider: "google", providerAccountId: { in: googleIds } } } },
      ],
    },
    select: {
      id: true,
      email: true,
      googleUserId: true,
      passwordHash: true,
      accounts: { select: { provider: true, providerAccountId: true } },
    },
  });
  return rows.map(({ passwordHash, accounts, ...user }) => ({
    ...user,
    googleLogins: accounts.filter((a) => a.provider === "google").map((a) => a.providerAccountId),
    unclaimed: passwordHash === null && accounts.length === 0,
  }));
}

export const UNVERIFIED_REASON =
  "A Qlass account already uses this person's email, but nothing shows it is theirs. Ask them to sign in to Qlass with Google, then retry. The course preview shows who this is.";
export const MISMATCH_REASON =
  "This person's email belongs to a Qlass account with a different Google account. Ask an admin to correct the account's email, then retry. The course preview shows who this is.";

/**
 * Find the account that is certainly this person. Sign-up does not verify
 * email addresses, so an address alone proves nothing, and neither does a
 * Google id an earlier import saved because the address matched. Proof is
 * having signed in with that Google account. A placeholder nobody has claimed
 * is safe too: it has no password, and only a Google sign-in can claim it.
 */
export function matchPerson(
  person: { googleUserId: string | null; email: string | null },
  accounts: RosterAccount[]
): { userId: string | null; problem: string | null } {
  const { googleUserId, email } = person;
  const found = (account: RosterAccount) => ({ userId: account.id, problem: null });
  const signedIn = accounts.find((a) => googleUserId !== null && a.googleLogins.includes(googleUserId));
  if (signedIn) return found(signedIn);
  const placeholder = accounts.find((a) => googleUserId !== null && a.googleUserId === googleUserId && a.unclaimed);
  if (placeholder) return found(placeholder);
  const holder = accounts.find((a) => email !== null && a.email.toLowerCase() === email);
  if (!holder) return { userId: null, problem: null };
  const others = [...holder.googleLogins, holder.unclaimed ? holder.googleUserId : null];
  if (googleUserId && others.some((id) => id !== null && id !== googleUserId)) {
    return { userId: null, problem: MISMATCH_REASON };
  }
  return holder.unclaimed ? found(holder) : { userId: null, problem: UNVERIFIED_REASON };
}

async function loadExisting(userId: string, snapshot: CourseSnapshot) {
  const klass = await prisma.class.findUnique({
    where: { googleCourseId: snapshot.id },
    select: {
      id: true,
      categories: { select: { id: true, googleTopicId: true } },
      memberships: { select: { userId: true, role: true } },
    },
  });
  const googleIds = [
    ...snapshot.people.flatMap((p) => p.googleUserId ?? []),
    ...snapshot.work.flatMap((w) => w.submissions.map((s) => s.googleUserId)),
  ];
  const emails = snapshot.people.flatMap((p) => p.email ?? []);
  const users = await loadAccounts(prisma, Array.from(new Set(googleIds)), emails);
  // Looked up by Google id alone: a match in another class must be noticed.
  const posts = await prisma.post.findMany({
    where: {
      OR: [
        { googleCourseWorkId: { in: snapshot.work.map((w) => w.id) } },
        { googleAnnouncementId: { in: snapshot.announcements.map((a) => a.id) } },
      ],
    },
    select: {
      id: true,
      classId: true,
      status: true,
      title: true,
      content: true,
      dueDate: true,
      points: true,
      linkUrl: true,
      youtubeUrl: true,
      googleCourseWorkId: true,
      googleAnnouncementId: true,
      category: { select: { googleTopicId: true } },
      attachments: { select: { driveFileId: true } },
      assignment: { select: { id: true, submissions: { select: submissionSelect } } },
    },
  });
  return { userId, klass, users, posts };
}

export type Existing = Awaited<ReturnType<typeof loadExisting>>;
type ExistingPost = Existing["posts"][number];
export type ExistingSubmission = Omit<
  NonNullable<ExistingPost["assignment"]>["submissions"][number],
  "attachments" | "studentId"
>;

export type PlannedFile = { file: SnapshotFile; action: Action; reason: string | null };
export type PlannedPerson = {
  person: SnapshotPerson;
  action: Action;
  userId: string | null;
  /** Why this person cannot be added, if they cannot. */
  problem: string | null;
};
export type PlannedSubmission = {
  submission: SnapshotSubmission;
  action: Action;
  gradeAction: Action | null;
  submissionId: string | null;
  files: PlannedFile[];
};
type PlannedPost = {
  action: Action;
  postId: string | null;
  /** Another class holds a post with this Google id, so it cannot be saved. */
  conflict: boolean;
  files: PlannedFile[];
};
export type PlannedWork = PlannedPost & {
  work: SnapshotWork;
  assignmentId: string | null;
  submissions: PlannedSubmission[];
};
export type PlannedAnnouncement = PlannedPost & { announcement: SnapshotAnnouncement };

export type CoursePlan = {
  snapshot: CourseSnapshot;
  classId: string | null;
  blocked: string | null;
  topics: { topic: { id: string; name: string }; action: Action }[];
  people: PlannedPerson[];
  work: PlannedWork[];
  announcements: PlannedAnnouncement[];
  /** Google id -> account, for students whose work can be imported. */
  students: Map<string, string | null>;
  counts: ImportCounts;
  newTeachers: string[];
  warnings: string[];
  token: string;
};

export const BLOCKED_REASON =
  "Another teacher already imported this course. Ask them to add you to the class as a teacher.";
export const RELEASED_FILE_REASON = "Already released to students, so no files were added.";

export function announcementTitle(text: string): string {
  return truncateText(text.trim(), 80) || "Announcement";
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null);
const sameTime = (a: Date | null, b: string | null) => (a?.getTime() ?? null) === (b ? new Date(b).getTime() : null);

/** What a submission import should write, given what is there now. */
export function decideSubmission(
  existing: ExistingSubmission | null,
  incoming: SnapshotSubmission,
  importGrades: boolean,
  released: boolean
) {
  const grade = importGrades ? incoming.grade : null;
  const status =
    grade !== null
      ? SubmissionStatus.GRADED
      : incoming.turnedIn
        ? SubmissionStatus.TURNED_IN
        : SubmissionStatus.ASSIGNED;
  const skipped = { status, grade: null, action: "skip" as Action, gradeAction: grade === null ? null : ("skip" as Action) };
  if (!existing) {
    return { ...skipped, grade, action: "create" as Action, gradeAction: grade === null ? null : ("create" as Action) };
  }
  // Students can act on a released assignment, and handing in a file or taking
  // work back leaves no other mark, so existing work there is never touched.
  // Work done in Qlass wins over Classroom.
  const local =
    released ||
    existing.googleSubmissionId !== incoming.id ||
    existing.textResponse !== null ||
    existing.linkUrl !== null;
  const graded =
    existing.grade !== null ||
    existing.status === SubmissionStatus.GRADED ||
    existing.status === SubmissionStatus.RETURNED;
  if (local || graded) return skipped;
  const changed = existing.status !== status || !sameTime(existing.turnedInAt, incoming.turnedInAt);
  return {
    status,
    grade,
    action: changed ? ("update" as Action) : ("skip" as Action),
    gradeAction: grade === null ? null : ("create" as Action),
  };
}

function planFiles(
  files: SnapshotFile[],
  attached: { driveFileId: string | null }[],
  include: boolean,
  locked: string | null
): PlannedFile[] {
  if (!include) return [];
  const have = new Set(attached.map((a) => a.driveFileId));
  return files.map((file) => {
    const reason = have.has(file.id) ? "Already in Qlass." : locked;
    return { file, action: reason ? "skip" : "create", reason };
  });
}

function planPost(existing: ExistingPost | undefined, classId: string | null, unchanged: (post: ExistingPost) => boolean) {
  if (!existing) return { action: "create" as Action, postId: null, conflict: false, released: false };
  if (existing.classId !== classId) return { action: "skip" as Action, postId: null, conflict: true, released: false };
  const released = existing.status !== PostStatus.DRAFT;
  return {
    action: released || unchanged(existing) ? ("skip" as Action) : ("update" as Action),
    postId: existing.id,
    conflict: false,
    released,
  };
}

/** Pure: everything it needs from the database is in `existing`. */
export function planCourse(snapshot: CourseSnapshot, existing: Existing, options: ImportOptions): CoursePlan {
  const { klass, userId } = existing;
  const classId = klass?.id ?? null;
  const roles = new Map(klass?.memberships.map((m) => [m.userId, m.role]));
  const own = roles.get(userId);
  const blocked = klass && !(own && isTeacherRole(own)) ? BLOCKED_REASON : null;
  const counts = emptyImportCounts();
  const warnings: string[] = [];
  const add = (kind: CountKind, action: Action) => {
    counts[kind][action === "create" ? "created" : action === "update" ? "updated" : "skipped"] += 1;
  };
  const addFiles = (files: PlannedFile[]) => files.forEach((f) => add("attachments", f.action));

  const topicIds = new Set(klass?.categories.map((c) => c.googleTopicId));
  const topics = snapshot.topics.map((topic) => {
    const action: Action = topicIds.has(topic.id) ? "skip" : "create";
    add("topics", action);
    return { topic, action };
  });
  const knownTopics = new Set(snapshot.topics.map((t) => t.id));

  // --- People ---
  const seen = new Set<string>();
  // Google id -> account (null: created by this import) whose work may come over.
  const students = new Map<string, string | null>();
  const people: PlannedPerson[] = [];
  const newTeachers: string[] = [];
  const problems: string[] = [];
  let withoutEmail = 0;
  for (const person of snapshot.people) {
    const key = person.googleUserId ?? person.email;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const match = matchPerson(person, existing.users);
    if (match.userId === userId || (person.googleUserId && person.googleUserId === snapshot.selfGoogleId)) continue;
    const kind = person.role === "TEACHER" ? "teachers" : "students";
    const label = `${person.name ?? "Someone"}${person.email ? ` (${person.email})` : ""}`;
    // A colleague who is already in the class gains nothing, so needs no proof.
    const holder = existing.users.find((u) => person.email !== null && u.email.toLowerCase() === person.email);
    const enrolled = holder !== undefined && roles.has(holder.id);
    if (match.problem && !(person.role === "TEACHER" && enrolled)) {
      people.push({ person, action: "skip", ...match });
      counts[kind].failed += 1;
      problems.push(label);
      continue;
    }
    const role = match.userId ? roles.get(match.userId) : undefined;
    const reachable = match.userId !== null || person.email !== null;
    if (!reachable) withoutEmail += 1;
    const action: Action = role || match.problem || !reachable ? "skip" : "create";
    people.push({ person, action, userId: match.userId, problem: null });
    add(kind, action);
    if (action === "create" && person.role === "TEACHER") newTeachers.push(label);
    if (person.googleUserId && person.role === "STUDENT" && reachable && (!role || role === ClassRole.STUDENT)) {
      students.set(person.googleUserId, match.userId);
    }
  }
  if (withoutEmail) {
    warnings.push(
      `Google did not share an email address for ${withoutEmail} ${withoutEmail === 1 ? "person" : "people"}, so they will be left out.`
    );
  }
  if (problems.length) {
    const shown = problems.slice(0, 5).join(", ") + (problems.length > 5 ? ` and ${problems.length - 5} more` : "");
    warnings.push(
      `Qlass cannot confirm these accounts, so they and their work will be left out until they sign in to Qlass with Google: ${shown}.`
    );
  }
  // With the roster switched off, work can still go to students already here.
  const refused = new Set(people.flatMap((p) => (p.problem && p.person.googleUserId) || []));
  for (const { googleUserId } of snapshot.work.flatMap((w) => w.submissions)) {
    if (students.has(googleUserId) || refused.has(googleUserId)) continue;
    const { userId: member } = matchPerson({ googleUserId, email: null }, existing.users);
    if (member && roles.get(member) === ClassRole.STUDENT) students.set(googleUserId, member);
  }

  // --- Coursework, with its files, submissions and grades. ---
  const workPosts = new Map(existing.posts.map((p) => [p.googleCourseWorkId, p]));
  let notOnRoster = 0;
  const work = snapshot.work.map((item): PlannedWork => {
    const post = workPosts.get(item.id);
    const topicId = item.topicId && knownTopics.has(item.topicId) ? item.topicId : null;
    const { released, ...planned } = planPost(
      post,
      classId,
      (p) =>
        p.title === item.title &&
        same(p.content, item.description) &&
        sameTime(p.dueDate, item.dueDate) &&
        p.points === item.points &&
        same(p.linkUrl, item.linkUrl) &&
        same(p.youtubeUrl, item.youtubeUrl) &&
        same(p.category?.googleTopicId, topicId)
    );
    const mine = planned.conflict ? undefined : post;
    if (planned.conflict) {
      counts.assignments.failed += 1;
      return { ...planned, work: item, assignmentId: null, files: [], submissions: [] };
    }
    add("assignments", planned.action);
    const files = planFiles(
      item.files,
      mine?.attachments ?? [],
      options.importAttachments,
      released ? RELEASED_FILE_REASON : null
    );
    addFiles(files);
    const prior = new Map(mine?.assignment?.submissions.map((s) => [s.googleSubmissionId, s]));
    const priorByStudent = new Map(mine?.assignment?.submissions.map((s) => [s.studentId, s]));
    const submissions = item.submissions.flatMap((submission): PlannedSubmission[] => {
      // Untouched work has nothing to bring over.
      const hasGrade = options.importGrades && submission.grade !== null;
      if (!submission.turnedIn && !hasGrade && !submission.files.length) return [];
      if (!students.has(submission.googleUserId)) {
        // People who could not be confirmed have their own warning.
        if (!refused.has(submission.googleUserId)) notOnRoster += 1;
        return [];
      }
      const studentId = students.get(submission.googleUserId);
      const row = (studentId && priorByStudent.get(studentId)) || prior.get(submission.id) || null;
      const decision = decideSubmission(row, submission, options.importGrades, released);
      const local = row !== null && row.googleSubmissionId !== submission.id;
      const subFiles = planFiles(
        submission.files,
        row?.attachments ?? [],
        options.importAttachments,
        local ? "The student already has work for this in Qlass." : row && released ? RELEASED_FILE_REASON : null
      );
      add("submissions", decision.action);
      if (decision.gradeAction) add("grades", decision.gradeAction);
      addFiles(subFiles);
      return [
        {
          submission,
          action: decision.action,
          gradeAction: decision.gradeAction,
          submissionId: row?.id ?? null,
          files: subFiles,
        },
      ];
    });
    if (item.submissionsError) {
      warnings.push(`Submissions for “${item.title}” could not be read. ${item.submissionsError}`);
    }
    return { ...planned, work: item, assignmentId: mine?.assignment?.id ?? null, files, submissions };
  });
  if (notOnRoster) {
    warnings.push(
      `${notOnRoster} ${notOnRoster === 1 ? "submission belongs" : "submissions belong"} to people who are not students in this import, so they will be left out.`
    );
  }

  const annPosts = new Map(existing.posts.map((p) => [p.googleAnnouncementId, p]));
  const announcements = snapshot.announcements.map((item): PlannedAnnouncement => {
    const post = annPosts.get(item.id);
    const { released, ...planned } = planPost(
      post,
      classId,
      (p) => same(p.content, item.text) && same(p.linkUrl, item.linkUrl) && same(p.youtubeUrl, item.youtubeUrl)
    );
    if (planned.conflict) {
      counts.announcements.failed += 1;
      return { ...planned, announcement: item, files: [] };
    }
    add("announcements", planned.action);
    const files = planFiles(
      item.files,
      post?.attachments ?? [],
      options.importAttachments,
      released ? RELEASED_FILE_REASON : null
    );
    addFiles(files);
    return { ...planned, announcement: item, files };
  });

  const conflicts = counts.assignments.failed + counts.announcements.failed;
  if (conflicts) {
    warnings.push(`${conflicts} ${conflicts === 1 ? "item is" : "items are"} already used by another class and cannot be imported.`);
  }
  const extraLinks = [...snapshot.work, ...snapshot.announcements].reduce((n, item) => n + item.extraLinks, 0);
  if (extraLinks) {
    warnings.push(
      `Qlass keeps one link and one video per post. ${extraLinks} extra ${extraLinks === 1 ? "link" : "links"} will not be copied.`
    );
  }

  // Submissions and grades are left out: students hand work in all day, and
  // that should not invalidate a preview. The log records what was imported.
  const fileKey = (f: PlannedFile) => [f.file.id, f.action];
  const token = hashOf({
    userId,
    options,
    classId,
    blocked,
    course: [snapshot.id, snapshot.name, snapshot.section, snapshot.description],
    topics,
    // Not the account id: another course in the same import may create it first.
    people: people.map((p) => [p.person.googleUserId, p.person.email, p.person.role, p.action, p.problem]),
    work: work.map(({ work: item, action, postId, files }) => [
      { ...item, submissions: undefined, submissionsError: undefined },
      action,
      postId,
      files.map(fileKey),
    ]),
    announcements: announcements.map((a) => [a.announcement, a.action, a.postId, a.files.map(fileKey)]),
  });

  return {
    snapshot, classId, blocked, topics, people, students, work, announcements, counts, newTeachers, warnings, token,
  };
}

export async function buildPlan(userId: string, snapshot: CourseSnapshot, options: ImportOptions): Promise<CoursePlan> {
  return planCourse(snapshot, await loadExisting(userId, snapshot), options);
}
