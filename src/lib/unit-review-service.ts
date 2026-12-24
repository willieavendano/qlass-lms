/**
 * Server half of colleague review: who may see a review, and every write.
 *
 * Invariants:
 * - Nothing here writes AgentRun, Post or ClassMembership. AgentRun.updatedAt
 *   is the token the teacher's release checks, so a review must not touch it.
 * - Access is worked out from the database on every call, never stored on a
 *   session: ending a review takes effect on the reviewer's next request.
 * - Each event and its notification commit together, once.
 */
import { randomUUID } from "node:crypto";
import { ClassRole, NotificationType, Prisma, SystemRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { unitDraftsSchema } from "@/lib/agent/schemas";
import { emailImmediateRecipients } from "@/lib/notify";
import { getClassMembership, isStaffRole, isTeacherRole, requireTeacherInClass } from "@/lib/permissions";
import {
  buildReviewContext,
  diffVersions,
  reviewContextSchema,
  summarizeReviews,
  type InboxItem,
  type ReviewAction,
  type ReviewDetail,
  type ReviewRequestInput,
  type ReviewSummary,
  type UnitReviewRow,
} from "@/lib/unit-review";

export class ReviewError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409, message: string) {
    super(message);
    this.name = "ReviewError";
  }
}

type Actor = { id: string; systemRole: SystemRole };
type Notice = { userId: string; type: NotificationType; title: string; body: string; link: string };

const TEACHER_ROLES = [ClassRole.OWNER, ClassRole.TEACHER];
const LEARNER_ROLES = [ClassRole.STUDENT, ClassRole.GUARDIAN];

const runSelect = {
  id: true,
  classId: true,
  status: true,
  updatedAt: true,
  publication: true,
  class: { select: { name: true, section: true } },
} as const;

type RunState = { status: string; updatedAt: Date; publication: unknown };

function publishedVersion(run: RunState): string | null {
  if (run.status !== "PUBLISHED") return null;
  const version = (run.publication as { version?: unknown } | null)?.version;
  return typeof version === "string" ? version : null;
}

/** Is `version` the unit's latest saved version, or the one that was released? */
function isCurrent(run: RunState, version: Date): boolean {
  if (run.status === "PUBLISHED") return publishedVersion(run) === version.toISOString();
  return run.updatedAt.getTime() === version.getTime();
}

const classLabel = (c: { name: string; section: string | null }) =>
  c.section ? `${c.name} (${c.section})` : c.name;

async function namesOf(ids: string[]): Promise<(id: string) => string> {
  const users = await prisma.user.findMany({
    where: { id: { in: Array.from(new Set(ids)) } },
    select: { id: true, name: true, email: true },
  });
  const names = new Map(users.map((u) => [u.id, u.name?.trim() || u.email]));
  return (id) => names.get(id) ?? "Removed account";
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function email(notice: Notice | null) {
  if (notice) await emailImmediateRecipients([notice.userId], notice);
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

async function loadReview(actor: Actor, reviewId: string) {
  const review = await prisma.colleagueReview.findUnique({
    where: { id: reviewId },
    include: {
      revision: { select: { version: true, drafts: true, run: { select: runSelect } } },
      events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  // One answer for "no such review" and "not yours", so ids cannot be probed.
  const missing = new ReviewError(404, "Review not found");
  if (!review) throw missing;

  const membership = await getClassMembership(actor.id, review.revision.run.classId);
  const teaches = !!membership && isTeacherRole(membership.role);
  const reviews =
    review.reviewerId === actor.id &&
    review.closedAt === null &&
    isStaffRole(actor.systemRole) &&
    (!membership || teaches);
  if (!reviews && !teaches) throw missing;
  return { review, run: review.revision.run, teaches, viewer: reviews ? ("reviewer" as const) : ("teacher" as const) };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listInbox(actor: Actor): Promise<InboxItem[]> {
  if (!isStaffRole(actor.systemRole)) throw new ReviewError(403, "Forbidden");
  const rows = await prisma.colleagueReview.findMany({
    where: {
      reviewerId: actor.id,
      closedAt: null,
      revision: {
        run: { class: { memberships: { none: { userId: actor.id, role: { in: LEARNER_ROLES } } } } },
      },
    },
    // Enum order puts REQUESTED first.
    orderBy: [{ state: "asc" }, { createdAt: "desc" }],
    take: 100,
    include: { revision: { select: { version: true, run: { select: runSelect } } } },
  });
  const nameOf = await namesOf(rows.map((r) => r.requesterId));
  return rows.map((r) => ({
    id: r.id,
    title: reviewContextSchema.parse(r.context).title,
    className: classLabel(r.revision.run.class),
    requesterName: nameOf(r.requesterId),
    state: r.state,
    requestedAt: r.createdAt.toISOString(),
    current: isCurrent(r.revision.run, r.revision.version),
  }));
}

export async function getReview(actor: Actor, reviewId: string): Promise<ReviewDetail> {
  const { review, run, teaches, viewer } = await loadReview(actor, reviewId);
  const version = { context: reviewContextSchema.parse(review.context), drafts: unitDraftsSchema.parse(review.revision.drafts) };

  // Compare only with a version this same reviewer decided on and can still open.
  const previous = await prisma.colleagueReview.findFirst({
    where: {
      reviewerId: review.reviewerId,
      closedAt: null,
      state: { in: ["APPROVED", "CHANGES_REQUESTED"] },
      revision: { runId: run.id, version: { lt: review.revision.version } },
    },
    orderBy: { revision: { version: "desc" } },
    select: { state: true, context: true, revision: { select: { version: true, drafts: true } } },
  });

  const nameOf = await namesOf([review.requesterId, review.reviewerId, ...review.events.map((e) => e.actorId)]);
  const open = review.closedAt === null;
  return {
    id: review.id,
    viewer,
    ...(teaches ? { classId: run.classId } : {}),
    className: classLabel(run.class),
    requesterName: nameOf(review.requesterId),
    reviewerName: nameOf(review.reviewerId),
    state: review.state,
    open,
    version: review.revision.version.toISOString(),
    current: isCurrent(run, review.revision.version),
    released: publishedVersion(run) === review.revision.version.toISOString(),
    ...version,
    previous: previous && {
      version: previous.revision.version.toISOString(),
      state: previous.state,
      changes: diffVersions(
        { context: reviewContextSchema.parse(previous.context), drafts: unitDraftsSchema.parse(previous.revision.drafts) },
        version
      ),
    },
    events: review.events.map((e) => ({
      id: e.id,
      kind: e.kind,
      actorName: nameOf(e.actorId),
      body: e.body,
      createdAt: e.createdAt.toISOString(),
    })),
    can: {
      comment: open,
      decide: viewer === "reviewer" && review.state === "REQUESTED",
      withdraw: open && teaches && review.reviewerId !== actor.id,
    },
  };
}

/** Review history for one unit. The caller has checked teacher access. */
export async function listUnitReviews(actorId: string, classId: string, runId: string): Promise<UnitReviewRow[]> {
  const run = await prisma.agentRun.findFirst({ where: { id: runId, classId }, select: runSelect });
  if (!run) throw new ReviewError(404, "Unit not found");
  const rows = await prisma.colleagueReview.findMany({
    where: { revision: { runId } },
    orderBy: { createdAt: "desc" },
    include: { revision: { select: { version: true } } },
  });
  const nameOf = await namesOf(rows.map((r) => r.reviewerId));
  return rows.map((r) => ({
    id: r.id,
    reviewerName: nameOf(r.reviewerId),
    state: r.state,
    current: isCurrent(run, r.revision.version),
    canWithdraw: r.closedAt === null && r.reviewerId !== actorId,
    version: r.revision.version.toISOString(),
    requestedAt: r.createdAt.toISOString(),
  }));
}

/** Review status for a page of units, keyed by run id. */
export async function reviewSummaries(runs: ({ id: string } & RunState)[]): Promise<Map<string, ReviewSummary>> {
  const rows = await prisma.colleagueReview.findMany({
    where: { revision: { runId: { in: runs.map((r) => r.id) } } },
    orderBy: { createdAt: "desc" },
    select: { reviewerId: true, state: true, revision: { select: { runId: true, version: true } } },
  });
  const out = new Map<string, ReviewSummary>();
  for (const run of runs) {
    const summary = summarizeReviews(
      rows
        .filter((r) => r.revision.runId === run.id)
        .map((r) => ({ reviewerId: r.reviewerId, state: r.state, current: isCurrent(run, r.revision.version) }))
    );
    if (summary) out.set(run.id, summary);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Ask one named staff member to review the unit's latest saved version.
 * Repeating the request returns the first one and notifies nobody again.
 */
export async function requestReview(
  actor: Actor & { name?: string | null; email: string },
  classId: string,
  runId: string,
  input: ReviewRequestInput
): Promise<{ id: string; created: boolean }> {
  if (!(await requireTeacherInClass(actor.id, classId))) throw new ReviewError(403, "Forbidden");

  const version = new Date(input.version);
  const run = await prisma.agentRun.findFirst({
    where: { id: runId, classId },
    select: { kind: true, input: true, outline: true, status: true, updatedAt: true },
  });
  if (!run) throw new ReviewError(404, "Unit not found");
  const revision = await prisma.unitRevision.findUnique({ where: { runId_version: { runId, version } } });
  if (run.status !== "REVIEW" || run.updatedAt.getTime() !== version.getTime() || !revision) {
    throw new ReviewError(409, "Save or reload this unit, then ask for a review of the latest version.");
  }

  const reviewer = await prisma.user.findUnique({
    where: { email: input.reviewerEmail },
    select: { id: true, systemRole: true, suspended: true },
  });
  if (reviewer?.id === actor.id) throw new ReviewError(400, "Choose someone other than yourself.");
  const membership = reviewer && (await getClassMembership(reviewer.id, classId));
  // One message for every reason, so this cannot be used to look up accounts.
  if (
    !reviewer ||
    reviewer.suspended ||
    !isStaffRole(reviewer.systemRole) ||
    (membership && !isTeacherRole(membership.role))
  ) {
    throw new ReviewError(400, "That email does not belong to a teacher or administrator who can review this unit.");
  }

  const id = randomUUID();
  const openKey = `${revision.id}:${reviewer.id}`;
  const context = buildReviewContext(run, unitDraftsSchema.parse(revision.drafts));
  const notice: Notice = {
    userId: reviewer.id,
    type: NotificationType.SYSTEM,
    title: `Review requested: ${context.title}`,
    body: `${actor.name?.trim() || actor.email} asked you to review a saved version of this unit.`,
    link: `/reviews/${id}`,
  };
  try {
    await prisma.$transaction([
      prisma.colleagueReview.create({
        data: {
          id,
          revisionId: revision.id,
          requesterId: actor.id,
          reviewerId: reviewer.id,
          context,
          openKey,
          events: { create: { key: "REQUESTED", kind: "REQUESTED", actorId: actor.id, body: input.message } },
        },
      }),
      prisma.notification.create({ data: notice }),
    ]);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await prisma.colleagueReview.findUnique({ where: { openKey }, select: { id: true } });
    if (!existing) throw new ReviewError(409, "That review just changed. Try again.");
    return { id: existing.id, created: false };
  }
  await email(notice);
  return { id, created: true };
}

/** Comment, decide or withdraw. */
export async function actOnReview(
  actor: Actor & { name?: string | null; email: string },
  reviewId: string,
  input: ReviewAction
): Promise<void> {
  const { review, run, teaches, viewer } = await loadReview(actor, reviewId);
  const title = reviewContextSchema.parse(review.context).title;
  const who = actor.name?.trim() || actor.email;
  const link = `/reviews/${review.id}`;
  const now = new Date();

  // The conditional update below locks the row, so a decision, a comment and a
  // withdrawal cannot interleave.
  let where: Prisma.ColleagueReviewWhereInput = { id: review.id, closedAt: null };
  let data: Prisma.ColleagueReviewUpdateManyMutationInput;
  let event: { key: string; kind: string; body?: string };
  let message: { type: NotificationType; title: string; body: string } | null;

  if (input.action === "decide") {
    if (viewer !== "reviewer") throw new ReviewError(403, "Only the named reviewer can decide.");
    const approved = input.decision === "APPROVED";
    where = { ...where, state: "REQUESTED" };
    data = { state: input.decision, decidedAt: now };
    event = { key: "DECISION", kind: input.decision, body: input.body };
    message = {
      type: NotificationType.SYSTEM,
      title: `${approved ? "Colleague approved" : "Changes requested"}: ${title}`,
      body: approved
        ? `${who} approved the version you sent. Approval does not release anything.`
        : `${who} asked for changes to the version you sent.`,
    };
  } else if (input.action === "withdraw") {
    if (review.reviewerId === actor.id) {
      throw new ReviewError(403, "You cannot end a review you were asked to do.");
    }
    if (!teaches) throw new ReviewError(403, "Only a teacher of this class can withdraw a review.");
    // Ending access after a decision keeps the decision on record.
    const pending = review.state === "REQUESTED";
    where = { ...where, state: review.state };
    data = { ...(pending ? { state: "WITHDRAWN" as const } : {}), closedAt: now, openKey: null };
    event = { key: "CLOSED", kind: pending ? "WITHDRAWN" : "ACCESS_ENDED" };
    message = pending
      ? {
          type: NotificationType.SYSTEM,
          title: `Review request withdrawn: ${title}`,
          body: `${who} no longer needs this review.`,
        }
      : null;
  } else {
    data = { updatedAt: now };
    event = { key: `COMMENT:${actor.id}:${input.key}`, kind: "COMMENTED", body: input.body };
    message = {
      type: NotificationType.COMMENT,
      title: `New review comment: ${title}`,
      body: `${who} commented on a unit review.`,
    };
  }

  // A retry that already landed is a success, not a conflict.
  const alreadyDone = async () =>
    (await prisma.colleagueReviewEvent.count({
      where: {
        reviewId: review.id,
        key: event.key,
        ...(input.action === "withdraw" ? {} : { kind: event.kind, actorId: actor.id }),
      },
    })) > 0;

  let notice: Notice | null = null;
  try {
    notice = await prisma.$transaction(async (tx) => {
      const claimed = await tx.colleagueReview.updateMany({ where, data });
      if (!claimed.count) throw new ReviewError(409, "This review has changed. Reload it to see the latest.");
      await tx.colleagueReviewEvent.create({ data: { reviewId: review.id, actorId: actor.id, ...event } });
      if (!message) return null;
      const recipient =
        viewer === "reviewer"
          ? await tx.classMembership
              .findFirst({
                where: {
                  classId: run.classId,
                  userId: review.requesterId,
                  role: { in: TEACHER_ROLES },
                  user: { suspended: false },
                },
                select: { userId: true },
              })
              .then((m) => m?.userId)
          : await tx.user
              .findFirst({
                where: {
                  id: review.reviewerId,
                  suspended: false,
                  systemRole: { in: [SystemRole.ADMIN, SystemRole.TEACHER] },
                },
                select: { id: true },
              })
              .then((u) => u?.id);
      if (!recipient) return null;
      const created: Notice = {
        userId: recipient,
        ...message,
        link: input.action === "withdraw" ? "/reviews" : link,
      };
      await tx.notification.create({ data: created });
      return created;
    });
  } catch (error) {
    const conflict = isUniqueViolation(error) || (error instanceof ReviewError && error.status === 409);
    if (conflict && (await alreadyDone())) return;
    throw error;
  }
  await email(notice);
}
