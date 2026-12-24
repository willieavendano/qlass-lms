/**
 * Google Classroom import: dry run, confirmed import, saved log, and retry of
 * whatever failed.
 *
 * An import never releases anything. Posts are created as drafts, grades are
 * saved unreturned, and no notification or email is sent. The rules for what
 * is created, refreshed or left alone live in classroom-plan.ts.
 */
import { randomUUID } from "node:crypto";
import { ClassRole, PostStatus, PostType, Prisma, SystemRole } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { demoSource, isDemoMode } from "@/lib/classroom-demo";
import {
  announcementTitle,
  buildPlan,
  decideSubmission,
  loadAccounts,
  matchPerson,
  RELEASED_FILE_REASON,
  type CoursePlan,
  type PlannedFile,
  type PlannedSubmission,
  type PlannedWork,
} from "@/lib/classroom-plan";
import {
  describeFailure,
  googleSource,
  ImportFailure,
  SAVE_REASON,
  type ClassroomSource,
  type CourseSnapshot,
} from "@/lib/classroom-source";
import {
  DEFAULT_OPTIONS,
  emptyImportCounts,
  type CountKind,
  type CoursePreview,
  type CourseStatus,
  type ImportCounts,
  type ImportLog,
  type ImportLogItem,
  type ImportLogSummary,
  type ImportOptions,
  type ItemKind,
  type ItemOutcome,
  type RunStatus,
} from "@/lib/classroom-import-types";
import { GoogleNotConnectedError } from "@/lib/google";
import { requireTeacherInClass } from "@/lib/permissions";
import { hashOf } from "@/lib/curriculum-placement";
import { putObject } from "@/lib/storage";
import { withSubmissionTransaction } from "@/lib/submission-transaction";
import { sanitizeUploadFileName, truncateText } from "@/lib/upload-access";
import { generateUniqueJoinCode } from "@/lib/utils";

export const importOptionsSchema = z
  .object({
    importStudents: z.boolean(),
    importAnnouncements: z.boolean(),
    importCoursework: z.boolean(),
    importSubmissions: z.boolean(),
    importGrades: z.boolean(),
    importAttachments: z.boolean(),
  })
  .partial()
  .transform((options): ImportOptions => ({ ...DEFAULT_OPTIONS, ...options }));

const STALE_REASON = "This course changed after the preview, so nothing was written. Preview it again.";
const BUSY_REASON = "Another import of this course is still running. Try again when it finishes.";
const INTERRUPTED_REASON = "The import was interrupted before this finished. Retry to pick up where it stopped.";
const SETTLED_REASON = "Nothing left to do. It is already in Qlass, was released, or is no longer in Google Classroom.";
const UNLOGGED_REASON = "Some items failed and could not be listed here. Retry to go through the course again.";
const CLASS_GONE_REASON = "The imported class no longer exists in Qlass.";

/** Longer than any single step, including a 50 MB download. */
const INTERRUPTED_AFTER_MS = 10 * 60_000;
const HEARTBEAT_MS = 5_000;

export class ImportRequestError extends Error {
  constructor(
    readonly status: 404 | 409,
    message: string
  ) {
    super(message);
    this.name = "ImportRequestError";
  }
}

/** This run was settled as interrupted, so whoever retried it owns the work now. */
class RunSuperseded extends Error {}

export async function getSource(userId: string): Promise<ClassroomSource> {
  return isDemoMode() ? demoSource : googleSource(userId);
}

/**
 * PostgreSQL cannot store NUL or half an emoji. Google text may hold either,
 * so it is cleaned once, before anything is compared or saved.
 */
const HALF_CHARACTER = new RegExp("\\p{Surrogate}", "gu");
function cleanText(text: string): string {
  return text.replace(/\u0000/g, "").replace(HALF_CHARACTER, "\uFFFD");
}

async function readCourse(source: ClassroomSource, courseId: string, options: ImportOptions): Promise<CourseSnapshot> {
  const snapshot = await source.snapshot(courseId, options);
  return JSON.parse(JSON.stringify(snapshot), (_key, value) => (typeof value === "string" ? cleanText(value) : value));
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

// ---------------------------------------------------------------------------
// Dry run
// ---------------------------------------------------------------------------

/** Reads Google and Qlass; writes nothing. */
export async function previewImport(
  userId: string,
  courseIds: string[],
  options: ImportOptions,
  source: ClassroomSource
): Promise<CoursePreview[]> {
  const previews: CoursePreview[] = [];
  for (const courseId of courseIds) {
    try {
      const plan = await buildPlan(userId, await readCourse(source, courseId, options), options);
      previews.push({
        courseId,
        name: plan.snapshot.name,
        section: plan.snapshot.section,
        action: plan.blocked ? "blocked" : plan.classId ? "update" : "create",
        classId: plan.blocked ? null : plan.classId,
        counts: plan.blocked ? emptyImportCounts() : plan.counts,
        newTeachers: plan.blocked ? [] : plan.newTeachers,
        warnings: plan.blocked ? [] : plan.warnings,
        reason: plan.blocked,
        token: plan.blocked ? null : plan.token,
      });
    } catch (error) {
      if (error instanceof GoogleNotConnectedError) throw error;
      previews.push({
        courseId,
        name: "",
        section: null,
        action: "unreadable",
        classId: null,
        counts: emptyImportCounts(),
        newTeachers: [],
        warnings: [],
        reason: describeFailure(error),
        token: null,
      });
    }
  }
  return previews;
}

// ---------------------------------------------------------------------------
// Writing one course
// ---------------------------------------------------------------------------

type ItemRef = { kind: ItemKind; googleId: string; parentId?: string; label: string };
type Written = "created" | "updated" | "skipped";

/** Never an email address: the log holds no student details. */
const personKey = (person: { googleUserId: string | null; email: string | null }) =>
  person.googleUserId ?? hashOf(person.email);
const refKey = (ref: Pick<ItemRef, "kind" | "googleId" | "parentId">) =>
  `${ref.kind}|${ref.parentId ?? ""}|${ref.googleId}`;
const quoted = (title: string) => `“${title.length > 100 ? truncateText(title, 99) + "…" : title}”`;

/** Counts outcomes and saves the ones worth keeping: files and failures. */
class Recorder {
  readonly counts: ImportCounts = emptyImportCounts();
  failures = 0;
  /** A failure is missing from the log, so only a full retry can find it. */
  incomplete = false;
  private skippedFiles: Prisma.ClassroomImportItemCreateManyInput[] = [];

  constructor(
    private readonly courseRowId: string,
    /** Null for a full import; otherwise the only items a retry may touch. */
    private readonly scope: Set<string> | null,
    readonly beat: () => Promise<void>
  ) {}

  inScope(...refs: ItemRef[]): boolean {
    return !this.scope || refs.some((ref) => this.scope!.has(refKey(ref)));
  }

  count(kind: CountKind, outcome: Written) {
    this.counts[kind][outcome] += 1;
  }

  async save(ref: ItemRef, outcome: ItemOutcome, reason: string | null = null) {
    const key = { courseId: this.courseRowId, kind: ref.kind, parentId: ref.parentId ?? "", googleId: ref.googleId };
    // A re-run skips every file it already has, so those are saved in one go.
    if (outcome === "SKIPPED" && !this.scope) {
      this.skippedFiles.push({ ...key, label: ref.label, outcome, reason });
      return;
    }
    try {
      await prisma.classroomImportItem.upsert({
        where: { courseId_kind_parentId_googleId: key },
        create: { ...key, label: ref.label, outcome, reason },
        update: { outcome, reason },
      });
    } catch (error) {
      // The log describes the import. It must never be what stops it.
      if (outcome === "FAILED") this.incomplete = true;
      console.error("[classroom-import] log write failed:", error instanceof Error ? error.name : "unknown error");
    }
  }

  async fail(ref: ItemRef, kind: CountKind, reason: string) {
    this.failures += 1;
    this.counts[kind].failed += 1;
    await this.save(ref, "FAILED", reason);
  }

  /** Mark a retried item as done. Full imports only log files and failures. */
  async resolve(ref: ItemRef) {
    if (this.scope?.has(refKey(ref))) await this.save(ref, "CREATED");
  }

  /** Run one item. A failure is recorded and does not stop the course. */
  async attempt<T>(ref: ItemRef, kind: CountKind, work: () => Promise<T>): Promise<T | null> {
    await this.beat();
    try {
      const result = await work();
      await this.resolve(ref);
      return result;
    } catch (error) {
      await this.fail(ref, kind, describeFailure(error));
      return null;
    }
  }

  async finish() {
    if (this.skippedFiles.length) {
      await prisma.classroomImportItem.createMany({ data: this.skippedFiles, skipDuplicates: true });
    }
    if (this.scope) {
      await prisma.classroomImportItem.updateMany({
        where: { courseId: this.courseRowId, outcome: "PENDING" },
        data: { outcome: "SKIPPED", reason: SETTLED_REASON },
      });
    }
  }
}

/** The class, its owner and its topics land together or not at all. */
async function writeClass(userId: string, plan: CoursePlan, recorder: Recorder): Promise<string> {
  const { snapshot } = plan;
  const joinCode = await generateUniqueJoinCode(
    async (code) => (await prisma.class.findUnique({ where: { joinCode: code } })) !== null
  );
  const topics = snapshot.topics.map((topic, order) => ({ name: topic.name, order, googleTopicId: topic.id }));
  let classId = plan.classId;
  if (classId) {
    await prisma.assignmentCategory.createMany({
      data: topics.map((topic) => ({ ...topic, classId: classId! })),
      skipDuplicates: true,
    });
  } else {
    const created = await prisma.class.create({
      data: {
        name: snapshot.name,
        section: snapshot.section,
        description: snapshot.description,
        joinCode,
        ownerId: userId,
        googleCourseId: snapshot.id,
        memberships: { create: { userId, role: ClassRole.OWNER } },
        categories: { createMany: { data: topics } },
      },
      select: { id: true },
    });
    classId = created.id;
  }
  for (const topic of plan.topics) recorder.count("topics", topic.action === "create" ? "created" : "skipped");
  return classId;
}

/** Returns the account behind each Google id whose work may be imported. */
async function writePeople(classId: string, plan: CoursePlan, recorder: Recorder): Promise<Map<string, string>> {
  const students = new Map<string, string>();
  plan.students.forEach((id, googleUserId) => id && students.set(googleUserId, id));
  for (const { person, action, problem } of plan.people) {
    const kind = person.role === "TEACHER" ? "teachers" : "students";
    const ref: ItemRef = {
      kind: "PERSON",
      googleId: personKey(person),
      label: person.role === "TEACHER" ? "A teacher on the roster" : "A student on the roster",
    };
    if (!recorder.inScope(ref)) continue;
    if (problem) {
      await recorder.fail(ref, kind, problem);
      continue;
    }
    if (action === "skip") {
      recorder.count(kind, "skipped");
      continue;
    }
    const added = await recorder.attempt(ref, kind, () =>
      prisma.$transaction(async (tx) => {
        const { googleUserId, email, name, image } = person;
        // Matched again here: an account may have appeared since the plan.
        const accounts = await loadAccounts(tx, googleUserId ? [googleUserId] : [], email ? [email] : []);
        const match = matchPerson(person, accounts);
        if (match.problem) throw new ImportFailure(match.problem);
        const stamped = accounts.some((a) => a.googleUserId !== null && a.googleUserId === googleUserId);
        // An existing account keeps its name, picture and system role. New
        // accounts are always students: staff access needs an admin.
        const fresh = { email: email!, name, image, systemRole: SystemRole.STUDENT };
        const id =
          match.userId ??
          (await tx.user.create({ data: { ...fresh, googleUserId: stamped ? null : googleUserId }, select: { id: true } })).id;
        if (googleUserId && match.userId && !stamped) {
          await tx.user.updateMany({ where: { id, googleUserId: null }, data: { googleUserId } });
        }
        // An existing membership keeps its role.
        const { count } = await tx.classMembership.createMany({
          data: [{ classId, userId: id, role: person.role === "TEACHER" ? ClassRole.TEACHER : ClassRole.STUDENT }],
          skipDuplicates: true,
        });
        return { id, created: count > 0 };
      })
    );
    if (!added) continue;
    recorder.count(kind, added.created ? "created" : "skipped");
    if (person.googleUserId && person.role === "STUDENT") students.set(person.googleUserId, added.id);
  }
  return students;
}

type FileTarget = { postId: string } | { submissionId: string };

/** Copy one Drive file. Returns false when it turned out not to be needed. */
async function writeFile(
  userId: string,
  source: ClassroomSource,
  planned: PlannedFile,
  target: FileTarget
): Promise<string | null> {
  const { file } = planned;
  const importKey = "postId" in target ? `post:${target.postId}:${file.id}` : `submission:${target.submissionId}:${file.id}`;
  const where = { ...target, driveFileId: file.id };
  // Checked again before the download: another import may have added it.
  if (await prisma.attachment.findFirst({ where, select: { id: true } })) return "Already in Qlass.";
  const { fileName: rawName, mimeType, buffer } = await source.download(file);
  // Drive names are free text and may hold slashes or "..".
  const fileName = sanitizeUploadFileName(cleanText(rawName)) ?? "attachment";
  // Supabase refuses keys with accents, brackets or "#". The real name is on
  // the attachment, which is where downloads read it from.
  const extension = /\.[A-Za-z0-9]{1,10}$/.exec(fileName)?.[0] ?? "";
  const storageKey = `uploads/${randomUUID()}/file${extension}`;
  try {
    await putObject(storageKey, buffer, mimeType);
  } catch {
    throw new ImportFailure("Qlass could not store this file. Try again.");
  }
  try {
    return await prisma.$transaction(async (tx) => {
      if ("postId" in target) {
        // Only while hidden. Moving updatedAt also means a teacher who has the
        // draft open must look again before releasing it.
        const { count } = await tx.post.updateMany({
          where: { id: target.postId, status: PostStatus.DRAFT },
          data: { updatedAt: new Date() },
        });
        if (!count) return RELEASED_FILE_REASON;
      }
      await tx.attachment.create({
        data: {
          ...target,
          fileName,
          mimeType,
          size: buffer.length,
          storageKey,
          uploaderId: userId,
          driveFileId: file.id,
          googleMaterialId: file.id,
          importKey,
        },
      });
      return null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return "Already in Qlass.";
    throw error;
  }
}

async function writeFiles(
  userId: string,
  source: ClassroomSource,
  recorder: Recorder,
  files: PlannedFile[],
  target: FileTarget,
  parents: ItemRef[],
  label: (file: PlannedFile) => string
) {
  const [parent] = parents;
  for (const planned of files) {
    const ref: ItemRef = {
      kind: "ATTACHMENT",
      googleId: planned.file.id,
      parentId: `${parent.kind}:${parent.googleId}`,
      label: label(planned),
    };
    if (!recorder.inScope(ref, ...parents)) continue;
    if (planned.action === "skip") {
      recorder.count("attachments", "skipped");
      await recorder.save(ref, "SKIPPED", planned.reason);
      continue;
    }
    await recorder.beat();
    try {
      const skipped = await writeFile(userId, source, planned, target);
      recorder.count("attachments", skipped ? "skipped" : "created");
      await recorder.save(ref, skipped ? "SKIPPED" : "CREATED", skipped);
    } catch (error) {
      await recorder.fail(ref, "attachments", describeFailure(error));
    }
  }
}

async function categoryIds(classId: string): Promise<Map<string | null, string>> {
  const rows = await prisma.assignmentCategory.findMany({
    where: { classId, googleTopicId: { not: null } },
    select: { id: true, googleTopicId: true },
  });
  return new Map(rows.map((row) => [row.googleTopicId, row.id]));
}

async function writeWork(
  userId: string,
  classId: string,
  categories: Map<string | null, string>,
  { work, action, postId }: PlannedWork
): Promise<{ postId: string; assignmentId: string; written: Written }> {
  const fields = {
    title: work.title,
    content: work.description,
    categoryId: categories.get(work.topicId) ?? null,
    dueDate: work.dueDate ? new Date(work.dueDate) : null,
    points: work.points,
    linkUrl: work.linkUrl,
    youtubeUrl: work.youtubeUrl,
  };
  const assignment = { instructions: work.description };
  if (!postId) {
    const post = await prisma.post.create({
      data: {
        ...fields,
        classId,
        authorId: userId,
        type: PostType.ASSIGNMENT,
        status: PostStatus.DRAFT,
        googleCourseWorkId: work.id,
        ...(work.createdAt ? { createdAt: new Date(work.createdAt) } : {}),
        assignment: { create: assignment },
      },
      select: { id: true, assignment: { select: { id: true } } },
    });
    return { postId: post.id, assignmentId: post.assignment!.id, written: "created" };
  }
  return prisma.$transaction(async (tx) => {
    let written: Written = "skipped";
    if (action === "update") {
      const { count } = await tx.post.updateMany({
        where: { id: postId, classId, status: PostStatus.DRAFT },
        data: fields,
      });
      if (count) written = "updated";
    }
    const saved = await tx.assignment.upsert({
      where: { postId },
      create: { postId, ...assignment },
      update: written === "updated" ? assignment : {},
      select: { id: true },
    });
    return { postId, assignmentId: saved.id, written };
  });
}

async function writeSubmission(
  userId: string,
  classId: string,
  assignmentId: string,
  maxPoints: number | null,
  { submission }: PlannedSubmission,
  importGrades: boolean,
  studentId: string
) {
  return withSubmissionTransaction(async (tx) => {
    const enrolled = await tx.classMembership.count({ where: { classId, userId: studentId, role: ClassRole.STUDENT } });
    if (!enrolled) throw new ImportFailure("This student is no longer in the class.");
    const { post } = await tx.assignment.findUniqueOrThrow({
      where: { id: assignmentId },
      select: { post: { select: { status: true } } },
    });
    const released = post.status !== PostStatus.DRAFT;
    const key = { assignmentId_studentId: { assignmentId, studentId } };
    const existing = await tx.submission.findUnique({
      where: key,
      select: {
        id: true,
        status: true,
        turnedInAt: true,
        textResponse: true,
        linkUrl: true,
        googleSubmissionId: true,
        grade: { select: { id: true } },
      },
    });
    const decision = decideSubmission(existing, submission, importGrades, released);
    const fields = {
      status: decision.status,
      turnedInAt: submission.turnedInAt ? new Date(submission.turnedInAt) : null,
    };
    let submissionId = existing?.id;
    if (decision.action === "create") {
      const elsewhere = await tx.submission.findUnique({
        where: { googleSubmissionId: submission.id },
        select: { id: true },
      });
      if (elsewhere) {
        throw new ImportFailure("This work was imported earlier under a different Qlass account. Ask an admin to check it.");
      }
      const created = await tx.submission.create({
        data: { ...key.assignmentId_studentId, ...fields, googleSubmissionId: submission.id },
        select: { id: true },
      });
      submissionId = created.id;
    } else if (decision.action === "update") {
      await tx.submission.update({ where: { id: submissionId }, data: fields });
    }
    if (decision.gradeAction === "create") {
      // Private until the teacher returns it, whatever Classroom's state was.
      await tx.grade.create({
        data: { submissionId: submissionId!, graderId: userId, points: decision.grade, maxPoints },
      });
    }
    return {
      submissionId: submissionId!,
      action: decision.action,
      gradeAction: decision.gradeAction,
      locked: existing !== null && (released || existing.googleSubmissionId !== submission.id),
    };
  });
}

const PAST: Record<"create" | "update" | "skip", Written> = { create: "created", update: "updated", skip: "skipped" };

async function executePlan(
  userId: string,
  plan: CoursePlan,
  options: ImportOptions,
  source: ClassroomSource,
  recorder: Recorder,
  classId: string
) {
  const students = await writePeople(classId, plan, recorder);
  const categories = await categoryIds(classId);

  for (const planned of plan.work) {
    const { work } = planned;
    const title = quoted(work.title);
    const workRef: ItemRef = { kind: "ASSIGNMENT", googleId: work.id, label: `Assignment ${title}` };
    const listRef: ItemRef = { kind: "SUBMISSION_LIST", googleId: work.id, label: `Submissions for ${title}` };
    let { postId, assignmentId } = planned;
    if (recorder.inScope(workRef)) {
      const saved = await recorder.attempt(workRef, "assignments", () => {
        if (planned.conflict) throw new ImportFailure("Another class already uses this Classroom assignment.");
        return writeWork(userId, classId, categories, planned);
      });
      if (!saved) continue;
      ({ postId, assignmentId } = saved);
      recorder.count("assignments", saved.written);
    }
    if (!postId || !assignmentId) continue;
    await writeFiles(userId, source, recorder, planned.files, { postId }, [workRef], (f) => `${quoted(f.file.name)} on ${title}`);

    if (recorder.inScope(listRef, workRef)) {
      if (work.submissionsError) await recorder.fail(listRef, "submissions", work.submissionsError);
      else await recorder.resolve(listRef);
    }
    for (const item of planned.submissions) {
      const subRef: ItemRef = {
        kind: "SUBMISSION",
        googleId: item.submission.id,
        parentId: work.id,
        label: `A student's work for ${title}`,
      };
      const studentId = students.get(item.submission.googleUserId);
      // Adding this person failed and is logged. Retrying them brings their work.
      if (!studentId) continue;
      const personRef: ItemRef = { kind: "PERSON", googleId: item.submission.googleUserId, label: "" };
      let submissionId = item.submissionId;
      let files = item.files;
      if (recorder.inScope(subRef, listRef, workRef, personRef)) {
        const targetId = assignmentId;
        const saved = await recorder.attempt(subRef, "submissions", () =>
          writeSubmission(userId, classId, targetId, work.points, item, options.importGrades, studentId)
        );
        if (!saved) continue;
        submissionId = saved.submissionId;
        recorder.count("submissions", PAST[saved.action]);
        if (saved.gradeAction) recorder.count("grades", PAST[saved.gradeAction]);
        // Released, or the student handed something in here, since the plan.
        if (saved.locked) files = files.map((f) => ({ ...f, action: "skip" }));
      }
      if (!submissionId) continue;
      await writeFiles(userId, source, recorder, files, { submissionId }, [subRef, listRef, workRef, personRef], () => `A student's file for ${title}`);
    }
  }

  for (const planned of plan.announcements) {
    const { announcement } = planned;
    const title = announcementTitle(announcement.text);
    const ref: ItemRef = {
      kind: "ANNOUNCEMENT",
      googleId: announcement.id,
      label: `Announcement ${quoted(title)}`,
    };
    let { postId } = planned;
    if (recorder.inScope(ref)) {
      const saved = await recorder.attempt(ref, "announcements", async () => {
        if (planned.conflict) throw new ImportFailure("Another class already uses this Classroom announcement.");
        const fields = {
          title,
          content: announcement.text,
          linkUrl: announcement.linkUrl,
          youtubeUrl: announcement.youtubeUrl,
        };
        if (postId) {
          if (planned.action !== "update") return { id: postId, written: "skipped" as Written };
          const { count } = await prisma.post.updateMany({
            where: { id: postId, classId, status: PostStatus.DRAFT },
            data: fields,
          });
          return { id: postId, written: (count ? "updated" : "skipped") as Written };
        }
        const post = await prisma.post.create({
          data: {
            ...fields,
            classId,
            authorId: userId,
            type: PostType.ANNOUNCEMENT,
            status: PostStatus.DRAFT,
            googleAnnouncementId: announcement.id,
            ...(announcement.createdAt ? { createdAt: new Date(announcement.createdAt) } : {}),
          },
          select: { id: true },
        });
        return { id: post.id, written: "created" as Written };
      });
      if (!saved) continue;
      postId = saved.id;
      recorder.count("announcements", saved.written);
    }
    if (!postId) continue;
    await writeFiles(userId, source, recorder, planned.files, { postId }, [ref], (f) => `${quoted(f.file.name)} on ${quoted(title)}`);
  }
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

function runStatus(courses: { status: string }[]): RunStatus {
  if (courses.every((c) => c.status === "DONE")) return "DONE";
  return courses.some((c) => c.status === "DONE" || c.status === "PARTIAL") ? "PARTIAL" : "FAILED";
}

async function finishRun(runId: string) {
  const courses = await prisma.classroomImportCourse.findMany({ where: { runId }, select: { status: true } });
  await prisma.classroomImportRun.updateMany({
    where: { id: runId, status: "RUNNING" },
    data: { status: runStatus(courses), finishedAt: new Date() },
  });
}

/** Settle runs whose process stopped, so their courses unlock and can be retried. */
export async function settleInterruptedRuns(now = Date.now()) {
  const runs = await prisma.classroomImportRun.findMany({
    where: { status: "RUNNING", heartbeatAt: { lt: new Date(now - INTERRUPTED_AFTER_MS) } },
    select: { id: true },
  });
  for (const { id: runId } of runs) {
    const open = { runId, status: { in: ["PENDING", "RUNNING"] } };
    await prisma.$transaction([
      prisma.classroomImportItem.updateMany({
        where: { outcome: "PENDING", course: open },
        data: { outcome: "FAILED", reason: INTERRUPTED_REASON },
      }),
      prisma.classroomImportCourse.updateMany({
        where: open,
        data: { status: "FAILED", reason: INTERRUPTED_REASON, activeKey: null },
      }),
    ]);
    await finishRun(runId);
  }
}

type CourseRow = {
  id: string;
  googleCourseId: string;
  itemsOnly: boolean;
  items: { kind: string; parentId: string; googleId: string }[];
};

type Outcome = { status: CourseStatus; reason?: string; classId?: string; name?: string; counts?: ImportCounts };

async function importCourse(
  userId: string,
  row: CourseRow,
  options: ImportOptions,
  source: ClassroomSource,
  expectedToken: string | null,
  beat: () => Promise<void>,
  setClass: (classId: string) => Promise<unknown>
): Promise<Outcome> {
  const plan = await buildPlan(userId, await readCourse(source, row.googleCourseId, options), options);
  const name = plan.snapshot.name;
  if (plan.blocked) return { status: "BLOCKED", reason: plan.blocked };
  if (expectedToken !== null && plan.token !== expectedToken) return { status: "STALE", reason: STALE_REASON };
  if (row.itemsOnly && !plan.classId) return { status: "BLOCKED", reason: CLASS_GONE_REASON };

  const scope = row.itemsOnly
    ? new Set(row.items.map((item) => refKey({ ...item, kind: item.kind as ItemKind })))
    : null;
  const recorder = new Recorder(row.id, scope, beat);
  let classId: string;
  try {
    classId = row.itemsOnly ? plan.classId! : await writeClass(userId, plan, recorder);
  } catch (error) {
    // Someone else imported this course a moment ago. Nothing was written.
    if (isUniqueViolation(error)) return { status: "STALE", reason: STALE_REASON };
    throw error;
  }
  await setClass(classId);
  await executePlan(userId, plan, options, source, recorder, classId);
  await recorder.finish();
  const done = { classId, name, counts: recorder.counts };
  if (recorder.incomplete) return { ...done, status: "FAILED", reason: UNLOGGED_REASON };
  return { ...done, status: recorder.failures ? "PARTIAL" : "DONE" };
}

async function processRun(
  userId: string,
  runId: string,
  options: ImportOptions,
  source: ClassroomSource,
  retrying: boolean
) {
  const rows = await prisma.classroomImportCourse.findMany({
    where: { runId },
    orderBy: { position: "asc" },
    select: {
      id: true,
      googleCourseId: true,
      itemsOnly: true,
      previewToken: true,
      items: { select: { kind: true, parentId: true, googleId: true } },
    },
  });
  let lastBeat = 0;
  const beat = async () => {
    if (Date.now() - lastBeat < HEARTBEAT_MS) return;
    lastBeat = Date.now();
    const { count } = await prisma.classroomImportRun.updateMany({
      where: { id: runId, status: "RUNNING" },
      data: { heartbeatAt: new Date() },
    });
    if (!count) throw new RunSuperseded();
  };

  for (const row of rows) {
    let outcome: Outcome;
    try {
      await beat();
      const { count } = await prisma.classroomImportCourse.updateMany({
        where: { id: row.id, status: "PENDING" },
        data: { status: "RUNNING", activeKey: row.googleCourseId },
      });
      if (!count) continue;
      outcome = await importCourse(userId, row, options, source, row.previewToken, beat, (classId) =>
        prisma.classroomImportCourse.update({ where: { id: row.id }, data: { classId } })
      );
    } catch (error) {
      if (error instanceof RunSuperseded) return;
      const busy = isUniqueViolation(error);
      // A confirmed import that never started needs a fresh preview; a retry
      // keeps its place and can simply be retried.
      outcome = {
        status: busy && !retrying ? "STALE" : "FAILED",
        reason: busy ? BUSY_REASON : describeFailure(error),
      };
    }
    const { counts, ...fields } = outcome;
    if (outcome.status === "FAILED" || outcome.status === "BLOCKED") {
      await prisma.classroomImportItem.updateMany({
        where: { courseId: row.id, outcome: "PENDING" },
        data: { outcome: outcome.status === "BLOCKED" ? "SKIPPED" : "FAILED", reason: outcome.reason ?? SAVE_REASON },
      });
    }
    await prisma.classroomImportCourse.updateMany({
      where: { id: row.id, status: { in: ["PENDING", "RUNNING"] } },
      data: { ...fields, ...(counts ? { counts } : {}), activeKey: null },
    });
  }
  await finishRun(runId);
}

/** Import the previewed courses. Each is independent: one failure never stops the rest. */
export async function startImport(
  userId: string,
  courses: { courseId: string; name: string; token: string }[],
  options: ImportOptions,
  source: ClassroomSource
): Promise<ImportLog> {
  await settleInterruptedRuns();
  const run = await prisma.classroomImportRun.create({
    data: {
      ownerId: userId,
      options,
      courses: {
        create: courses.map(({ courseId, name, token }, position) => ({
          googleCourseId: courseId,
          name,
          position,
          previewToken: token,
        })),
      },
    },
    select: { id: true },
  });
  await processRun(userId, run.id, options, source, false);
  return getImportLog(userId, run.id);
}

const RETRYABLE = ["FAILED", "PARTIAL"];

/**
 * Retry what failed in one run, as a new run. Courses that failed outright are
 * imported again; otherwise only the failed items are touched.
 */
export async function retryImport(userId: string, runId: string, source: ClassroomSource): Promise<ImportLog> {
  await settleInterruptedRuns();
  const run = await prisma.classroomImportRun.findFirst({
    where: { id: runId, ownerId: userId },
    include: {
      courses: {
        where: { status: { in: RETRYABLE }, retriedInRunId: null },
        orderBy: { position: "asc" },
        include: { items: { where: { outcome: "FAILED" } } },
      },
    },
  });
  if (!run) throw new ImportRequestError(404, "Import not found");
  if (run.status === "RUNNING") throw new ImportRequestError(409, "This import is still running.");
  const nothing = new ImportRequestError(409, "There is nothing left to retry in this import.");
  if (!run.courses.length) throw nothing;
  // Teaching access may have been removed since the first attempt.
  for (const course of run.courses) {
    if (course.classId && !(await requireTeacherInClass(userId, course.classId))) {
      throw new ImportRequestError(409, "You no longer teach one of these classes.");
    }
  }

  const options = importOptionsSchema.parse(run.options);
  const retry = await prisma.$transaction(async (tx) => {
    const created = await tx.classroomImportRun.create({
      data: {
        ownerId: userId,
        options,
        retryOfId: run.id,
        courses: {
          create: run.courses.map((course, position) => {
            const itemsOnly = course.itemsOnly || course.status === "PARTIAL";
            return {
              googleCourseId: course.googleCourseId,
              name: course.name,
              classId: course.classId,
              position,
              itemsOnly,
              // Once a class exists the course has moved on from its preview.
              previewToken: course.classId ? null : course.previewToken,
              items: {
                create: itemsOnly
                  ? course.items.map(({ kind, parentId, googleId, label }) => ({
                      kind,
                      parentId,
                      googleId,
                      label,
                      outcome: "PENDING",
                    }))
                  : [],
              },
            };
          }),
        },
      },
      select: { id: true },
    });
    const claimed = await tx.classroomImportCourse.updateMany({
      where: { id: { in: run.courses.map((c) => c.id) }, retriedInRunId: null },
      data: { retriedInRunId: created.id },
    });
    if (claimed.count !== run.courses.length) throw nothing;
    return created;
  });
  await processRun(userId, retry.id, options, source, true);
  return getImportLog(userId, retry.id);
}

// ---------------------------------------------------------------------------
// Log
// ---------------------------------------------------------------------------

const ITEMS_SHOWN = 200;

function toSummary(run: {
  id: string;
  status: string;
  retryOfId: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  courses: { status: string; retriedInRunId: string | null }[];
}) {
  return {
    id: run.id,
    status: run.status as RunStatus,
    retryOfId: run.retryOfId,
    createdAt: run.createdAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    canRetry: run.status !== "RUNNING" && run.courses.some((c) => RETRYABLE.includes(c.status) && !c.retriedInRunId),
  };
}

/** The caller's own recent imports, newest first. */
export async function listImportLogs(userId: string): Promise<ImportLogSummary[]> {
  await settleInterruptedRuns();
  const runs = await prisma.classroomImportRun.findMany({
    where: { ownerId: userId },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { courses: { orderBy: { position: "asc" }, select: { name: true, status: true, retriedInRunId: true } } },
  });
  return runs.map((run) => ({
    ...toSummary(run),
    courses: run.courses.map((c) => ({ name: c.name, status: c.status as CourseStatus })),
  }));
}

/** One of the caller's own imports. Anyone else's reads as not found. */
export async function getImportLog(userId: string, runId: string): Promise<ImportLog> {
  const run = await prisma.classroomImportRun.findFirst({
    where: { id: runId, ownerId: userId },
    include: {
      courses: { orderBy: { position: "asc" }, include: { _count: { select: { items: true } } } },
    },
  });
  if (!run) throw new ImportRequestError(404, "Import not found");
  const courses = [];
  for (const course of run.courses) {
    const select = { id: true, kind: true, label: true, outcome: true, reason: true } as const;
    const where = { courseId: course.id };
    // Failures always come first and are never cut off by successes.
    const failed = await prisma.classroomImportItem.findMany({
      where: { ...where, outcome: "FAILED" },
      orderBy: { id: "asc" },
      take: ITEMS_SHOWN,
      select,
    });
    const rest = await prisma.classroomImportItem.findMany({
      where: { ...where, outcome: { not: "FAILED" } },
      orderBy: { id: "asc" },
      take: ITEMS_SHOWN - failed.length,
      select,
    });
    const items = [...failed, ...rest] as ImportLogItem[];
    courses.push({
      id: course.id,
      name: course.name,
      classId: course.classId,
      itemsOnly: course.itemsOnly,
      status: course.status as CourseStatus,
      counts: course.counts as ImportCounts | null,
      reason: course.reason,
      retried: course.retriedInRunId !== null,
      items,
      moreItems: course._count.items - items.length,
    });
  }
  return { ...toSummary(run), courses };
}
