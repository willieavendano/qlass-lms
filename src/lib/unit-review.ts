/**
 * Colleague review: shapes, labels and the version diff. No Prisma and no
 * Node-only APIs, so the pages import from here too.
 *
 * A colleague review is optional advice on one exact saved version. It is not
 * the teacher's own review before release, and approval here releases nothing.
 */
import { z } from "zod";
import type { UnitDrafts } from "@/lib/agent/schemas";

export const REVIEW_TEXT_LIMIT = 4000;

export type ReviewState = "REQUESTED" | "CHANGES_REQUESTED" | "APPROVED" | "WITHDRAWN";
export type ReviewDecision = "APPROVED" | "CHANGES_REQUESTED";

const text = z.string().trim().min(1).max(REVIEW_TEXT_LIMIT);

export const reviewRequestSchema = z
  .object({
    version: z.string().datetime(),
    reviewerEmail: z.string().trim().toLowerCase().email().max(320),
    message: text.optional(),
  })
  .strict();
export type ReviewRequestInput = z.infer<typeof reviewRequestSchema>;

export const reviewActionSchema = z.union([
  // `key` is chosen by the client so a retried comment is stored once.
  z.object({ action: z.literal("comment"), key: z.string().uuid(), body: text }).strict(),
  z.object({ action: z.literal("decide"), decision: z.literal("APPROVED"), body: text.optional() }).strict(),
  z.object({ action: z.literal("decide"), decision: z.literal("CHANGES_REQUESTED"), body: text }).strict(),
  z.object({ action: z.literal("withdraw") }).strict(),
]);
export type ReviewAction = z.infer<typeof reviewActionSchema>;

/** What a reviewer may know about a unit besides its drafts. */
export const reviewContextSchema = z.object({
  title: z.string(),
  objectives: z.array(z.string()),
  lessons: z.array(z.object({ title: z.string(), summary: z.string() })),
  gradeLevel: z.string().optional(),
  standards: z.string().optional(),
  origin: z.enum(["AI", "TEACHER", "CURRICULUM"]),
  curriculumTitle: z.string().optional(),
});
export type ReviewContext = z.infer<typeof reviewContextSchema>;

const outlineShape = z.object({
  title: z.string().trim().min(1),
  objectives: z.array(z.string()),
  lessons: z.array(z.object({ title: z.string(), summary: z.string() })),
});
const inputShape = z.object({
  gradeLevel: z.string().optional().catch(undefined),
  standards: z.string().optional().catch(undefined),
  curriculum: z.object({ title: z.string() }).optional().catch(undefined),
});

/**
 * Pick the reviewable facts out of a run. An allowlist: the model name, AI
 * review, internal ids and anything else on the run stay behind.
 */
export function buildReviewContext(
  run: { kind: string; input: unknown; outline: unknown },
  drafts: UnitDrafts
): ReviewContext {
  const outline = outlineShape.safeParse(run.outline);
  const input = inputShape.safeParse(run.input);
  const { gradeLevel, standards, curriculum } = input.success ? input.data : {};
  return {
    title: outline.success ? outline.data.title : drafts.material.title,
    objectives: outline.success ? outline.data.objectives : [],
    lessons: outline.success ? outline.data.lessons : [],
    ...(gradeLevel ? { gradeLevel } : {}),
    ...(standards ? { standards } : {}),
    origin: run.kind === "UNIT_BUILD" ? "AI" : curriculum ? "CURRICULUM" : "TEACHER",
    ...(curriculum ? { curriculumTitle: curriculum.title } : {}),
  };
}

export const REVIEW_STATE_LABEL: Record<ReviewState, string> = {
  REQUESTED: "Awaiting colleague review",
  CHANGES_REQUESTED: "Colleague asked for changes",
  APPROVED: "Colleague approved",
  WITHDRAWN: "Review request withdrawn",
};

export type ReviewSummary = { state: ReviewState; current: boolean };

/**
 * One line for a unit. Only reviews of the latest version speak for it; an
 * approval of an earlier version is never reported as an approval. Expects
 * newest first: a reviewer asked again about one version replaces their own
 * earlier outcome, never another reviewer's.
 */
export function summarizeReviews(
  reviews: { reviewerId: string; state: ReviewState; current: boolean }[]
): ReviewSummary | null {
  const live = reviews.filter((r) => r.state !== "WITHDRAWN");
  const latest = new Map<string, ReviewState>();
  for (const r of live) {
    if (r.current && !latest.has(r.reviewerId)) latest.set(r.reviewerId, r.state);
  }
  const outcomes = Array.from(latest.values());
  for (const state of ["CHANGES_REQUESTED", "REQUESTED", "APPROVED"] as const) {
    if (outcomes.includes(state)) return { state, current: true };
  }
  return live.length ? { state: live[0].state, current: false } : null;
}

export function reviewSummaryLabel(summary: ReviewSummary): string {
  return summary.current
    ? REVIEW_STATE_LABEL[summary.state]
    : "Colleague review covers an earlier version";
}

// ---------------------------------------------------------------------------
// Version diff
// ---------------------------------------------------------------------------

export type DiffLine = { kind: "same" | "added" | "removed" | "gap"; text: string };
export type FieldChange = { label: string; format?: "date"; lines: DiffLine[] };

const MAX_CELLS = 1_000_000;
const CONTEXT_LINES = 2;

const mark = (kind: DiffLine["kind"], lines: string[]) => lines.map((text) => ({ kind, text }));

/** Line diff by longest common subsequence. */
export function diffLines(before: string[], after: string[]): DiffLine[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  const a = before.slice(start, before.length - end);
  const b = after.slice(start, after.length - end);
  const middle: DiffLine[] = [];
  if (a.length * b.length > MAX_CELLS) {
    middle.push(...mark("removed", a), ...mark("added", b));
  } else {
    const width = b.length + 1;
    const common = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        common[i * width + j] =
          a[i] === b[j]
            ? common[(i + 1) * width + j + 1] + 1
            : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        middle.push({ kind: "same", text: a[i] });
        i += 1;
        j += 1;
      } else if (i < a.length && (j === b.length || common[(i + 1) * width + j] >= common[i * width + j + 1])) {
        middle.push({ kind: "removed", text: a[i] });
        i += 1;
      } else {
        middle.push({ kind: "added", text: b[j] });
        j += 1;
      }
    }
  }
  return [
    ...mark("same", before.slice(0, start)),
    ...middle,
    ...mark("same", before.slice(before.length - end)),
  ];
}

/** Drop unchanged lines far from any change, leaving a gap marker. */
function trimContext(lines: DiffLine[]): DiffLine[] {
  const keep = lines.map((_, i) =>
    lines
      .slice(Math.max(0, i - CONTEXT_LINES), i + CONTEXT_LINES + 1)
      .some((line) => line.kind !== "same")
  );
  const out: DiffLine[] = [];
  lines.forEach((line, i) => {
    if (keep[i]) out.push(line);
    else if (out[out.length - 1]?.kind !== "gap") out.push({ kind: "gap", text: "" });
  });
  return out;
}

export type ReviewableVersion = { context: ReviewContext; drafts: UnitDrafts };

/** Every field that differs between two versions, in reading order. */
export function diffVersions(before: ReviewableVersion, after: ReviewableVersion): FieldChange[] {
  const changes: FieldChange[] = [];
  const compare = (label: string, a: string[], b: string[], format?: "date") => {
    const lines = diffLines(a, b);
    if (lines.some((line) => line.kind !== "same")) {
      changes.push({ label, ...(format ? { format } : {}), lines: trimContext(lines) });
    }
  };
  const lessons = (c: ReviewContext) => c.lessons.map((l) => `${l.title}: ${l.summary}`);
  const optional = (value?: string) => (value ? [value] : []);

  compare("Unit title", [before.context.title], [after.context.title]);
  compare("Objectives", before.context.objectives, after.context.objectives);
  compare("Lessons", lessons(before.context), lessons(after.context));
  compare("Grade level", optional(before.context.gradeLevel), optional(after.context.gradeLevel));
  compare("Standards", optional(before.context.standards), optional(after.context.standards));
  compare("Material title", [before.drafts.material.title], [after.drafts.material.title]);
  compare("Material", before.drafts.material.body.split("\n"), after.drafts.material.body.split("\n"));

  // Pair assignments by title first, so reordering is not shown as a rewrite.
  // Whatever is left pairs up in order; a renamed assignment lands there.
  const old = before.drafts.assignments;
  const now = after.drafts.assignments;
  const free = new Set(old.map((_, i) => i));
  const pair = now.map((assignment) => {
    const match = Array.from(free).find((i) => old[i].title === assignment.title);
    if (match !== undefined) free.delete(match);
    return match;
  });
  now.forEach((_, i) => {
    if (pair[i] !== undefined) return;
    const next = Array.from(free)[0];
    if (next !== undefined) {
      pair[i] = next;
      free.delete(next);
    }
  });

  now.forEach((assignment, i) => {
    const from = pair[i];
    const prior = from === undefined ? undefined : old[from];
    const label = `Assignment ${i + 1}`;
    compare(`${label}: title`, prior ? [prior.title] : [], [assignment.title]);
    if (from !== undefined) compare(`${label}: position`, [`${from + 1}`], [`${i + 1}`]);
    compare(`${label}: instructions`, prior?.instructions.split("\n") ?? [], assignment.instructions.split("\n"));
    compare(`${label}: questions`, prior?.questions ?? [], assignment.questions);
    compare(`${label}: points`, prior ? [`${prior.points}`] : [], [`${assignment.points}`]);
    compare(`${label}: due date`, optional(prior?.dueDate), optional(assignment.dueDate), "date");
  });
  Array.from(free).forEach((i) => {
    compare(`Removed assignment: ${old[i].title}`, [...old[i].instructions.split("\n"), ...old[i].questions], []);
  });
  return changes;
}

// ---------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------

export type InboxItem = {
  id: string;
  title: string;
  className: string;
  requesterName: string;
  state: ReviewState;
  requestedAt: string;
  current: boolean;
};

export type UnitReviewRow = {
  id: string;
  reviewerName: string;
  state: ReviewState;
  current: boolean;
  canWithdraw: boolean;
  version: string;
  requestedAt: string;
};

export type ReviewDetail = {
  id: string;
  viewer: "reviewer" | "teacher";
  /** Teachers of the class only. */
  classId?: string;
  className: string;
  requesterName: string;
  reviewerName: string;
  state: ReviewState;
  open: boolean;
  version: string;
  /** Whether this is still the unit's latest saved version. */
  current: boolean;
  released: boolean;
  context: ReviewContext;
  drafts: UnitDrafts;
  previous: { version: string; state: ReviewState; changes: FieldChange[] } | null;
  events: { id: string; kind: string; actorName: string; body: string | null; createdAt: string }[];
  can: { comment: boolean; decide: boolean; withdraw: boolean };
};
