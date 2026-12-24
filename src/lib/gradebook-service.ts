/**
 * Gradebook reads and writes. Teacher-only: nothing here is shaped for a
 * learner. Callers must already have passed requireTeacherInClass().
 *
 * Submission scores stay in Grade, which remains their source of truth. An
 * assignment gets a GradeItem row the first time a setting, excusal or score
 * needs one, so no existing row was copied or rewritten.
 */
import { ClassRole, PostStatus, PostType, Prisma, ScoreEntryKind, SubmissionStatus } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  calculateGrade, itemIssues,
  type CellResult, type GradeItemInput, type GradeResult, type ItemIssue, type ScoreInput,
} from "@/lib/grade-calculation";
import { DEFAULT_POLICY, policyRulesSchema, type PolicyInput, type PolicyRules } from "@/lib/grading-policy";
import { readReturnedGrade, returnedGradeSelect } from "@/lib/returned-grade";
import { withSubmissionTransaction } from "@/lib/submission-transaction";

type Tx = Prisma.TransactionClient;

export class GradebookError extends Error {
  constructor(public status: 400 | 404 | 409, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const points = z.number().refine(
  (value) => /^\d{1,6}(\.\d{1,2})?$/.test(String(value)),
  "Use 0 or more, with up to two decimals"
);
const maximum = points.refine((value) => value > 0, "Use a maximum above zero");
const reason = z.string().trim().min(1).max(500);
const title = z.string().trim().min(1).max(200);
const settings = {
  categoryKey: z.string().min(1).nullable().optional(),
  counts: z.boolean().optional(),
  visible: z.boolean().optional(),
  extraCredit: z.boolean().optional(),
};

/** Names a column: an assignment, or an item that stands on its own. */
const itemRef = { assignmentId: z.string().min(1).optional(), itemId: z.string().min(1).optional() };
const oneRef = (ref: ItemRef) => Boolean(ref.assignmentId) !== Boolean(ref.itemId);
const oneRefMessage = "Name one assignment or one item";
export type ItemRef = { assignmentId?: string; itemId?: string };

export const createItemSchema = z.object({
  title,
  maxPoints: maximum.nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
  ...settings,
}).strict();

export const updateItemSchema = z.object({
  ...itemRef,
  title: title.optional(),
  maxPoints: maximum.nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
  ...settings,
}).strict().refine(oneRef, oneRefMessage);

const target = { ...itemRef, studentId: z.string().min(1) };
export const scoreSchema = z.union([
  z.object({
    ...target,
    action: z.literal("SCORE"),
    /** Null clears a score. It is never read as zero. */
    points: points.nullable(),
    returned: z.boolean(),
    reason: reason.optional(),
  }).strict(),
  z.object({ ...target, action: z.enum(["EXCUSE", "UNEXCUSE"]), reason }).strict(),
]).refine(oneRef, oneRefMessage);

export const historyQuerySchema = z.object(target).strict().refine(oneRef, oneRefMessage);

// ---------------------------------------------------------------------------
// Policy
// ---------------------------------------------------------------------------

function latestPolicyRow(db: Tx, classId: string) {
  return db.gradingPolicyVersion.findFirst({ where: { classId }, orderBy: { version: "desc" } });
}

async function currentPolicy(db: Tx, classId: string): Promise<{ version: number; rules: PolicyRules }> {
  const row = await latestPolicyRow(db, classId);
  // An unreadable policy must fail loudly, not fall back to other rules.
  return row
    ? { version: row.version, rules: policyRulesSchema.parse(row.rules) }
    : { version: 0, rules: DEFAULT_POLICY };
}

async function namesOf(ids: string[]) {
  const users = await prisma.user.findMany({
    where: { id: { in: Array.from(new Set(ids)) } },
    select: { id: true, name: true, email: true },
  });
  return new Map(users.map((u) => [u.id, u.name ?? u.email]));
}

export async function listPolicies(classId: string) {
  const rows = await prisma.gradingPolicyVersion.findMany({ where: { classId }, orderBy: { version: "desc" } });
  const names = await namesOf(rows.map((r) => r.createdById));
  return rows.map((row) => ({
    version: row.version,
    rules: policyRulesSchema.parse(row.rules),
    createdAt: row.createdAt,
    createdBy: names.get(row.createdById) ?? "Account removed",
  }));
}

export async function savePolicy(classId: string, actorId: string, input: PolicyInput) {
  return withSubmissionTransaction(async (tx) => {
    const current = await currentPolicy(tx, classId);
    if (current.version !== input.baseVersion) {
      throw new GradebookError(409, "The policy changed. Refresh before saving.");
    }
    const known = new Set(current.rules.categories.map((c) => c.key));
    const keys = input.rules.categories.flatMap((c) => c.key ?? []);
    if (keys.some((key) => !known.has(key)) || new Set(keys).size !== keys.length) {
      throw new GradebookError(400, "Unknown category");
    }
    const rules: PolicyRules = {
      format: 1,
      ...input.rules,
      categories: input.rules.categories.map((c) => ({ ...c, key: c.key ?? randomUUID() })),
    };
    const version = current.version + 1;
    await tx.gradingPolicyVersion.create({ data: { classId, version, rules, createdById: actorId } });
    return { version, rules };
  });
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

const assignmentPost = { type: PostType.ASSIGNMENT, status: PostStatus.PUBLISHED } as const;

async function checkCategory(tx: Tx, classId: string, key: string | null | undefined) {
  if (!key) return;
  const { rules } = await currentPolicy(tx, classId);
  if (!rules.categories.some((c) => c.key === key)) {
    throw new GradebookError(400, "Choose a category in the current policy");
  }
}

function linkedItem(tx: Tx, assignmentId: string, post: {
  classId: string; title: string; points: number | null; dueDate: Date | null;
}) {
  return tx.gradeItem.upsert({
    where: { assignmentId },
    create: {
      assignmentId, classId: post.classId, title: post.title, maxPoints: post.points, dueAt: post.dueDate,
    },
    update: {},
  });
}

/** Resolve a column in this class, adding an assignment's row if it has none. */
async function resolveItem(tx: Tx, classId: string, ref: ItemRef) {
  if (ref.assignmentId) {
    const assignment = await tx.assignment.findFirst({
      where: { id: ref.assignmentId, post: { classId, ...assignmentPost } },
      select: { id: true, post: { select: { classId: true, title: true, points: true, dueDate: true } } },
    });
    if (!assignment) throw new GradebookError(404, "Item not found");
    const item = await linkedItem(tx, assignment.id, assignment.post);
    return { id: item.id, assignmentId: assignment.id, maxPoints: assignment.post.points };
  }
  const item = await tx.gradeItem.findFirst({ where: { id: ref.itemId, classId, assignmentId: null } });
  if (!item) throw new GradebookError(404, "Item not found");
  return { id: item.id, assignmentId: null, maxPoints: item.maxPoints && Number(item.maxPoints) };
}

export async function createItem(classId: string, input: z.infer<typeof createItemSchema>) {
  return withSubmissionTransaction(async (tx) => {
    await checkCategory(tx, classId, input.categoryKey);
    const { dueAt, ...data } = input;
    const item = await tx.gradeItem.create({ data: { ...data, classId, dueAt: dueAt ? new Date(dueAt) : null } });
    return { itemId: item.id };
  });
}

export async function updateItem(classId: string, input: z.infer<typeof updateItemSchema>) {
  return withSubmissionTransaction(async (tx) => {
    const { assignmentId, itemId, title, maxPoints, dueAt, ...flags } = input;
    const item = await resolveItem(tx, classId, { assignmentId, itemId });
    if (item.assignmentId && (title !== undefined || maxPoints !== undefined || dueAt !== undefined)) {
      throw new GradebookError(400, "Title, points and due date come from the assignment");
    }
    if (maxPoints !== undefined && maxPoints !== item.maxPoints) {
      // Each score keeps the maximum it was given out of. Only a missing
      // maximum can be filled in once scores exist.
      const conflict = await tx.scoreEntry.count({
        where: {
          gradeItemId: item.id,
          kind: ScoreEntryKind.SCORE,
          ...(item.maxPoints === null && maxPoints !== null && { points: { gt: maxPoints } }),
        },
      });
      if (conflict) throw new GradebookError(409, "Scores already recorded here don't allow that maximum");
    }
    await checkCategory(tx, classId, flags.categoryKey);
    await tx.gradeItem.update({
      where: { id: item.id },
      data: { ...flags, title, maxPoints, dueAt: dueAt ? new Date(dueAt) : dueAt },
    });
  });
}

// ---------------------------------------------------------------------------
// Scores
// ---------------------------------------------------------------------------

type Score = { points: string | number | null; maxPoints: string | number | null };
type EntryRow = {
  kind: ScoreEntryKind;
  points: Prisma.Decimal | null;
  maxPoints: Prisma.Decimal | null;
  returned: boolean;
};

const asNumber = (value: string | number | null) => (value === null ? null : Number(value));
const sameScore = (a: Score, b: Score) =>
  asNumber(a.points) === asNumber(b.points) && asNumber(a.maxPoints) === asNumber(b.maxPoints);

/** Collapse one student's entries for one item, oldest first. */
function summarize(entries: EntryRow[]) {
  let excused = false;
  let latest: Score | null = null;
  let returned: Score | null = null;
  for (const entry of entries) {
    if (entry.kind !== ScoreEntryKind.SCORE) {
      excused = entry.kind === ScoreEntryKind.EXCUSE;
      continue;
    }
    latest = {
      points: entry.points?.toString() ?? null,
      maxPoints: entry.maxPoints?.toString() ?? null,
    };
    if (entry.returned) returned = latest;
  }
  return { excused, latest, returned };
}

export async function recordScore(classId: string, actorId: string, input: z.infer<typeof scoreSchema>) {
  return withSubmissionTransaction(async (tx) => {
    const enrollment = await tx.classMembership.findUnique({
      where: { classId_userId: { classId, userId: input.studentId } },
      select: { role: true },
    });
    if (enrollment?.role !== ClassRole.STUDENT) throw new GradebookError(404, "Student not found");
    const item = await resolveItem(tx, classId, input);
    const where = { gradeItemId: item.id, studentId: input.studentId };
    const history = summarize(await tx.scoreEntry.findMany({ where, orderBy: { sequence: "asc" } }));

    if (input.action !== "SCORE") {
      // Repeating a request must not add a second event.
      if (history.excused === (input.action === "EXCUSE")) return;
      await tx.scoreEntry.create({
        data: { ...where, actorId, kind: input.action, reason: input.reason },
      });
      return;
    }

    if (item.assignmentId && await tx.grade.findFirst({
      where: { points: { not: null }, submission: { assignmentId: item.assignmentId, studentId: input.studentId } },
      select: { id: true },
    })) {
      throw new GradebookError(409, "Change this score from the assignment's grading page");
    }
    const next: Score = { points: input.points, maxPoints: input.points === null ? null : item.maxPoints };
    if (input.points !== null && item.maxPoints !== null && input.points > item.maxPoints) {
      throw new GradebookError(400, "Points cannot exceed maximum");
    }
    if (input.returned && history.returned) {
      // Replaying a return must not overwrite a more recent private draft.
      if (sameScore(history.returned, next)) return;
      if (!input.reason) throw new GradebookError(400, "Give a reason for changing a returned score");
    }
    await tx.scoreEntry.create({
      data: {
        ...where, actorId, kind: ScoreEntryKind.SCORE, ...next,
        returned: input.returned,
        previousPoints: history.latest?.points,
        previousMaxPoints: history.latest?.maxPoints,
        reason: input.reason,
      },
    });
  });
}

/** Add a submission grade's change to the history, in the grade's transaction. */
export async function recordGradeChange(tx: Tx, change: {
  assignmentId: string;
  post: { classId: string; title: string; points: number | null; dueDate: Date | null };
  studentId: string;
  actorId: string;
  previous: { points: number | null; maxPoints: number | null } | null;
  points: number | null;
  maxPoints: number | null;
  returned: boolean;
  reason?: string;
}) {
  const { points, maxPoints } = change;
  // Feedback on its own is not a score, and must not look like clearing one.
  if (points === null) return;
  const existing = await tx.gradeItem.findUnique({
    where: { assignmentId: change.assignmentId }, select: { id: true },
  });
  // The first grade may replace a score recorded before any work came in.
  const graded = change.previous && change.previous.points !== null ? change.previous : null;
  const previous: Score | null = graded ?? (existing && summarize(await tx.scoreEntry.findMany({
    where: { gradeItemId: existing.id, studentId: change.studentId }, orderBy: { sequence: "asc" },
  })).latest);
  if (!change.returned && previous && sameScore(previous, { points, maxPoints })) return;
  const item = existing ?? await linkedItem(tx, change.assignmentId, change.post);
  await tx.scoreEntry.create({
    data: {
      gradeItemId: item.id,
      studentId: change.studentId,
      actorId: change.actorId,
      kind: ScoreEntryKind.SCORE,
      points,
      maxPoints,
      returned: change.returned,
      previousPoints: previous?.points,
      previousMaxPoints: previous?.maxPoints,
      reason: change.reason,
    },
  });
}

export async function listHistory(classId: string, query: z.infer<typeof historyQuerySchema>) {
  const entries = await prisma.scoreEntry.findMany({
    where: {
      studentId: query.studentId,
      gradeItem: { classId, ...(query.assignmentId ? { assignmentId: query.assignmentId } : { id: query.itemId }) },
    },
    orderBy: { sequence: "desc" },
  });
  const names = await namesOf(entries.map((e) => e.actorId));
  return entries.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    points: entry.points?.toString() ?? null,
    maxPoints: entry.maxPoints?.toString() ?? null,
    previousPoints: entry.previousPoints?.toString() ?? null,
    previousMaxPoints: entry.previousMaxPoints?.toString() ?? null,
    returned: entry.returned,
    reason: entry.reason,
    actor: names.get(entry.actorId) ?? "Account removed",
    createdAt: entry.createdAt,
  }));
}

// ---------------------------------------------------------------------------
// The grid
// ---------------------------------------------------------------------------

export type GradebookItem = GradeItemInput & {
  /** Set for assignment columns; `id` is then the assignment's id. */
  assignmentId: string | null;
  postId: string | null;
  title: string;
  issues: ItemIssue[];
};
export type GradebookCell = CellResult & {
  /** The returned score. Private values appear only in `draft`. */
  points: Score["points"];
  maxPoints: Score["maxPoints"];
  draft: Score | null;
  /** The score belongs to a submission and is edited on its grading page. */
  fromSubmission: boolean;
};
export type GradebookStudentRow = Omit<GradeResult, "cells"> & {
  id: string;
  name: string | null;
  email: string;
  cells: GradebookCell[];
};
export type Gradebook = {
  asOf: Date;
  policy: { version: number; rules: PolicyRules };
  items: GradebookItem[];
  students: GradebookStudentRow[];
};

export async function loadGradebook(classId: string, asOf = new Date()): Promise<Gradebook> {
  const [policy, memberships, posts, manualItems, entries] = await Promise.all([
    currentPolicy(prisma, classId),
    prisma.classMembership.findMany({
      where: { classId, role: ClassRole.STUDENT },
      select: { user: { select: { id: true, name: true, email: true } } },
    }),
    prisma.post.findMany({
      where: { classId, ...assignmentPost },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, title: true, points: true, dueDate: true,
        assignment: {
          select: {
            id: true,
            gradeItem: true,
            // Feedback and private comments are deliberately not selected.
            submissions: {
              select: {
                studentId: true, isLate: true, status: true,
                grade: { select: { points: true, maxPoints: true, ...returnedGradeSelect } },
              },
            },
          },
        },
      },
    }),
    prisma.gradeItem.findMany({ where: { classId, assignmentId: null }, orderBy: { createdAt: "asc" } }),
    prisma.scoreEntry.findMany({
      where: { gradeItem: { classId } },
      orderBy: { sequence: "asc" },
      select: { gradeItemId: true, studentId: true, kind: true, points: true, maxPoints: true, returned: true },
    }),
  ]);

  const entriesByCell = new Map<string, EntryRow[]>();
  for (const entry of entries) {
    const key = `${entry.gradeItemId}:${entry.studentId}`;
    const list = entriesByCell.get(key);
    if (list) list.push(entry);
    else entriesByCell.set(key, [entry]);
  }

  const columns = [
    ...posts.flatMap(({ assignment, ...post }) => assignment ? [{
      row: assignment.gradeItem,
      submissions: new Map(assignment.submissions.map((s) => [s.studentId, s])),
      base: {
        id: assignment.id, assignmentId: assignment.id, postId: post.id, title: post.title,
        maxPoints: post.points, dueAt: post.dueDate,
      },
    }] : []),
    ...manualItems.map((row) => ({
      row,
      submissions: null,
      base: {
        id: row.id, assignmentId: null, postId: null, title: row.title,
        maxPoints: row.maxPoints?.toString() ?? null, dueAt: row.dueAt,
      },
    })),
  ].map((column) => {
    const input = {
      ...column.base,
      categoryKey: column.row?.categoryKey ?? null,
      counts: column.row?.counts ?? true,
      visible: column.row?.visible ?? true,
      extraCredit: column.row?.extraCredit ?? false,
    };
    return { ...column, item: { ...input, issues: itemIssues(policy.rules, input) } };
  });
  const items = columns.map((c) => c.item);

  const students = memberships.map(({ user }): GradebookStudentRow => {
    const scores = new Map<string, ScoreInput>();
    const shown = new Map<string, Pick<GradebookCell, "points" | "maxPoints" | "draft" | "fromSubmission">>();
    for (const { row, submissions, item } of columns) {
      const history = summarize((row && entriesByCell.get(`${row.id}:${user.id}`)) ?? []);
      const submission = submissions?.get(user.id);
      // A grade with feedback but no points is not a score.
      const grade = submission?.grade && submission.grade.points !== null ? submission.grade : null;
      const returnedGrade = readReturnedGrade(grade);
      // A submission's own score wins over anything recorded before it came in.
      const returned: Score | null =
        returnedGrade && returnedGrade.points !== null ? returnedGrade : history.returned;
      const current: Score | null = grade ?? history.latest;
      const hasDraft = current !== null &&
        (returned ? !sameScore(current, returned) : current.points !== null);
      scores.set(item.id, {
        returned,
        hasDraft,
        submitted: Boolean(submission && submission.status !== SubmissionStatus.ASSIGNED),
        excused: history.excused,
        late: Boolean(grade && submission?.isLate),
      });
      shown.set(item.id, {
        points: returned?.points ?? null,
        maxPoints: returned?.maxPoints ?? null,
        draft: hasDraft ? { points: current.points, maxPoints: current.maxPoints } : null,
        fromSubmission: Boolean(grade),
      });
    }
    const { cells, ...result } = calculateGrade(policy.rules, items, scores, asOf);
    return { ...user, ...result, cells: cells.map((cell) => ({ ...cell, ...shown.get(cell.itemId)! })) };
  });
  const label = (s: GradebookStudentRow) => s.name ?? s.email;
  students.sort((a, b) => label(a).localeCompare(label(b)));
  return { asOf, policy, items, students };
}
