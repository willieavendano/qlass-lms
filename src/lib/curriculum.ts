/**
 * Curriculum import format (`qlass.curriculum`, version 1) and the pure logic
 * that turns one unit plus one section's dates into Unit Builder drafts.
 *
 * Client-safe: no database, no Node-only modules. The server half lives in
 * `curriculum-placement.ts`. The format is documented in
 * `docs/curriculum-import.md`; keep the two in step.
 */
import { z } from "zod";
import {
  assignmentDraftSchema,
  materialDraftSchema,
  unitOutlineSchema,
  type UnitOutline,
} from "@/lib/agent/schemas";

export const CURRICULUM_FORMAT = "qlass.curriculum";
export const CURRICULUM_VERSION = 1;

export const CURRICULUM_LIMITS = {
  /** Units in one document. */
  units: 40,
  /** Sections one request may place into. */
  targets: 12,
  /** Characters of JSON accepted for one document. */
  documentChars: 400_000,
  /** Largest relative offset, in days. */
  offsetDays: 400,
} as const;

const KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const keySchema = z
  .string()
  .regex(KEY_PATTERN, "Use lowercase letters, digits, dots, dashes or underscores (64 max).");

const instantSchema = z
  .string()
  .datetime({ offset: true, message: "Use an ISO date and time such as 2027-01-15T23:59:00Z." });

const offsetSchema = z.number().int().min(0).max(CURRICULUM_LIMITS.offsetDays);

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const dateOnlySchema = z.string().refine(isCalendarDate, "Use a date such as 2027-01-15.");
const timeOnlySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time such as 23:59.");

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Document format
// ---------------------------------------------------------------------------

export const curriculumAssignmentSchema = assignmentDraftSchema
  .extend({
    key: keySchema.optional(),
    /** Absolute due date. Used when no relative date can be resolved. */
    dueDate: instantSchema.optional(),
    /** Days after the unit starts. Needs a start date in the section. */
    dueOffsetDays: offsetSchema.optional(),
  })
  .strict();
export type CurriculumAssignment = z.infer<typeof curriculumAssignmentSchema>;

export const curriculumUnitSchema = z
  .object({
    key: keySchema,
    title: z.string().trim().min(1).max(200),
    /** Days after the section's start date that this unit begins. */
    startOffsetDays: offsetSchema.optional(),
    objectives: z.array(z.string().trim().min(1)).max(12).optional(),
    lessons: z
      .array(z.object({ title: z.string().trim().min(1), summary: z.string().trim().min(1) }).strict())
      .max(20)
      .optional(),
    material: materialDraftSchema.strict(),
    assignments: z.array(curriculumAssignmentSchema).min(1).max(8),
  })
  .strict();
export type CurriculumUnit = z.infer<typeof curriculumUnitSchema>;

export const curriculumDocumentSchema = z
  .object({
    format: z.literal(CURRICULUM_FORMAT),
    version: z.literal(CURRICULUM_VERSION),
    id: keySchema,
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).optional(),
    units: z.array(curriculumUnitSchema).min(1).max(CURRICULUM_LIMITS.units),
  })
  .strict()
  .superRefine((doc, ctx) => {
    const unitKeys = new Set<string>();
    doc.units.forEach((unit, u) => {
      if (unitKeys.has(unit.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["units", u, "key"],
          message: `Unit key "${unit.key}" is used more than once.`,
        });
      }
      unitKeys.add(unit.key);
      const assignmentKeys = new Set<string>();
      unit.assignments.forEach((assignment, a) => {
        const key = assignmentKey(assignment, a);
        if (assignmentKeys.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["units", u, "assignments", a, "key"],
            message: `Assignment key "${key}" is used more than once in this unit.`,
          });
        }
        assignmentKeys.add(key);
      });
    });
  });
export type CurriculumDocument = z.infer<typeof curriculumDocumentSchema>;

/** An assignment's key: its own, or its 1-based position (`a1`, `a2`, ...). */
export function assignmentKey(assignment: { key?: string }, index: number): string {
  return assignment.key ?? `a${index + 1}`;
}

export type CurriculumIssue = { path: string; message: string };
export type CurriculumParseResult =
  | { ok: true; document: CurriculumDocument }
  | { ok: false; issues: CurriculumIssue[] };

function issuePath(path: (string | number)[]): string {
  return path.reduce<string>(
    (out, part) => (typeof part === "number" ? `${out}[${part}]` : out ? `${out}.${part}` : part),
    ""
  );
}

/** Validate an already-parsed value against the versioned format. */
export function parseCurriculum(value: unknown): CurriculumParseResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, issues: [{ path: "", message: "The curriculum must be a JSON object." }] };
  }
  const head = value as { format?: unknown; version?: unknown };
  if (head.format !== CURRICULUM_FORMAT) {
    return {
      ok: false,
      issues: [{ path: "format", message: `Set "format" to "${CURRICULUM_FORMAT}".` }],
    };
  }
  if (head.version !== CURRICULUM_VERSION) {
    return {
      ok: false,
      issues: [
        {
          path: "version",
          message: `This Qlass reads version ${CURRICULUM_VERSION} of the format; the file says ${JSON.stringify(head.version) ?? "nothing"}.`,
        },
      ],
    };
  }
  const parsed = curriculumDocumentSchema.safeParse(value);
  if (parsed.success) return { ok: true, document: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      path: issuePath(issue.path),
      message: issue.message,
    })),
  };
}

/** Parse pasted or uploaded text. Never throws. */
export function parseCurriculumText(text: string): CurriculumParseResult {
  if (text.length > CURRICULUM_LIMITS.documentChars) {
    return {
      ok: false,
      issues: [
        {
          path: "",
          message: `The file is too large (${text.length.toLocaleString("en-US")} characters; the limit is ${CURRICULUM_LIMITS.documentChars.toLocaleString("en-US")}).`,
        },
      ],
    };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    return { ok: false, issues: [{ path: "", message: `Not valid JSON. ${detail}`.trim() }] };
  }
  return parseCurriculum(value);
}

/** The curriculum id used when a class's own saved units are exported. */
export function savedUnitsCurriculumId(classId: string): string {
  const safe = classId.toLowerCase().replace(/[^a-z0-9._-]/g, "-").slice(0, 48);
  return `saved-units.${safe}`;
}

// ---------------------------------------------------------------------------
// Section targets
// ---------------------------------------------------------------------------

export const unitOverrideSchema = z
  .object({
    /** Leave this unit out of the section. */
    skip: z.boolean().optional(),
    /** Start this unit on a specific day, instead of start date + offset. */
    startDate: dateOnlySchema.optional(),
    /** Per-assignment due date by assignment key. `null` removes the date. */
    due: z.record(keySchema, instantSchema.nullable()).optional(),
  })
  .strict();
export type UnitOverride = z.infer<typeof unitOverrideSchema>;

export const placementTargetSchema = z
  .object({
    classId: z.string().min(1).max(64),
    /** Day the section starts the curriculum; anchors `startOffsetDays`. */
    startDate: dateOnlySchema.optional(),
    /** Wall-clock time relative due dates fall on. Defaults to 23:59. */
    dueTime: timeOnlySchema.optional(),
    /** Overrides by unit key. */
    units: z.record(keySchema, unitOverrideSchema).optional(),
  })
  .strict();
export type PlacementTarget = z.infer<typeof placementTargetSchema>;

export const placementRequestSchema = z
  .object({
    document: z.unknown(),
    /** IANA zone used to turn section dates into instants. */
    timeZone: z.string().min(1).max(64).refine(isValidTimeZone, "Unknown time zone."),
    targets: z
      .array(placementTargetSchema)
      .min(1, "Choose at least one section.")
      .max(CURRICULUM_LIMITS.targets)
      .refine(
        (targets) => new Set(targets.map((t) => t.classId)).size === targets.length,
        "Each section may appear once."
      ),
  })
  .strict();
export type PlacementRequest = z.infer<typeof placementRequestSchema>;

/** Overrides that name a unit or assignment the document does not have. */
export function findUnknownOverrides(
  document: CurriculumDocument,
  targets: PlacementTarget[]
): CurriculumIssue[] {
  const issues: CurriculumIssue[] = [];
  const units = new Map(document.units.map((unit) => [unit.key, unit]));
  targets.forEach((target, t) => {
    for (const [unitKey, override] of Object.entries(target.units ?? {})) {
      const unit = units.get(unitKey);
      if (!unit) {
        issues.push({
          path: `targets[${t}].units.${unitKey}`,
          message: `The curriculum has no unit "${unitKey}".`,
        });
        continue;
      }
      const keys = new Set(unit.assignments.map(assignmentKey));
      for (const key of Object.keys(override.due ?? {})) {
        if (!keys.has(key)) {
          issues.push({
            path: `targets[${t}].units.${unitKey}.due.${key}`,
            message: `Unit "${unitKey}" has no assignment "${key}".`,
          });
        }
      }
    }
  });
  return issues;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export const DEFAULT_DUE_TIME = "23:59";

/** Add whole calendar days to a `YYYY-MM-DD` date. */
export function addCalendarDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function zoneOffsetMs(timeZone: string, instant: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant at which a wall clock in `timeZone` reads `date` `time`.
 * Follows the zone's daylight-saving rules for that particular day.
 */
export function zonedDateTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let instant = wall - zoneOffsetMs(timeZone, wall);
  instant = wall - zoneOffsetMs(timeZone, instant);
  return new Date(instant);
}

// ---------------------------------------------------------------------------
// Resolving one unit for one section
// ---------------------------------------------------------------------------

export type DueSource = "override" | "relative" | "file" | "none";

/** What is written to `AgentRun.drafts`. `dueDate` is an ISO UTC instant. */
export type PlacedAssignmentDraft = {
  title: string;
  instructions: string;
  points: number;
  questions: string[];
  dueDate?: string;
};
export type PlacedUnitDrafts = {
  assignments: PlacedAssignmentDraft[];
  material: { title: string; body: string };
};

export type ResolvedDue = {
  key: string;
  title: string;
  dueDate: string | null;
  source: DueSource;
};

export type ResolvedUnit = {
  unitKey: string;
  title: string;
  skipped: boolean;
  /** Resolved first day of the unit, when one is known. */
  startDate: string | null;
  outline: UnitOutline | null;
  drafts: PlacedUnitDrafts;
  due: ResolvedDue[];
  warnings: string[];
};

/**
 * Apply one section's dates and overrides to one unit.
 *
 * Due date precedence, per assignment: an explicit override, then
 * `dueOffsetDays` from a known unit start, then the file's absolute
 * `dueDate`, then no date.
 */
export function resolveUnit(
  unit: CurriculumUnit,
  target: Pick<PlacementTarget, "startDate" | "dueTime" | "units">,
  timeZone: string
): ResolvedUnit {
  const override = target.units?.[unit.key];
  const dueTime = target.dueTime ?? DEFAULT_DUE_TIME;
  const startDate =
    override?.startDate ??
    (target.startDate !== undefined && unit.startOffsetDays !== undefined
      ? addCalendarDays(target.startDate, unit.startOffsetDays)
      : null);

  let unresolvedRelative = 0;
  const due: ResolvedDue[] = [];
  const assignments = unit.assignments.map((assignment, index) => {
    const key = assignmentKey(assignment, index);
    const explicit = override?.due?.[key];
    let dueDate: string | null = null;
    let source: DueSource = "none";
    if (explicit !== undefined) {
      dueDate = explicit === null ? null : new Date(explicit).toISOString();
      source = "override";
    } else if (assignment.dueOffsetDays !== undefined && startDate) {
      const day = addCalendarDays(startDate, assignment.dueOffsetDays);
      dueDate = zonedDateTimeToUtc(day, dueTime, timeZone).toISOString();
      source = "relative";
    } else if (assignment.dueDate !== undefined) {
      dueDate = new Date(assignment.dueDate).toISOString();
      source = "file";
    }
    if (assignment.dueOffsetDays !== undefined && source !== "relative" && source !== "override") {
      unresolvedRelative += 1;
    }
    due.push({ key, title: assignment.title, dueDate, source });
    const draft: PlacedAssignmentDraft = {
      title: assignment.title,
      instructions: assignment.instructions,
      points: assignment.points,
      questions: assignment.questions,
    };
    if (dueDate) draft.dueDate = dueDate;
    return draft;
  });

  const warnings: string[] = [];
  if (unresolvedRelative > 0 && !override?.skip) {
    const reason =
      target.startDate === undefined
        ? "this section has no start date"
        : "the unit has no startOffsetDays";
    warnings.push(
      `${unresolvedRelative} relative due ${unresolvedRelative === 1 ? "date was" : "dates were"} not scheduled because ${reason}.`
    );
  }

  const outline = unitOutlineSchema.safeParse({
    title: unit.title,
    objectives: unit.objectives ?? [],
    lessons: unit.lessons ?? [],
  });

  return {
    unitKey: unit.key,
    title: unit.title,
    skipped: override?.skip === true,
    startDate,
    outline: outline.success ? outline.data : null,
    drafts: { assignments, material: { title: unit.material.title, body: unit.material.body } },
    due,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Plan and result shapes shared with the UI
// ---------------------------------------------------------------------------

/**
 * - `create`: a new hidden draft will be made.
 * - `update`: the hidden draft placed earlier gets a new revision.
 * - `unchanged`: already placed with identical content; nothing is written.
 * - `edited`: placed earlier and since edited by a teacher; left alone.
 * - `released`: placed earlier and already released to students; left alone.
 * - `skipped`: left out by a section override.
 * - `source`: this section is where the saved units came from.
 */
export type UnitAction =
  | "create"
  | "update"
  | "unchanged"
  | "edited"
  | "released"
  | "skipped"
  | "source";

export const UNIT_ACTIONS: UnitAction[] = [
  "create",
  "update",
  "unchanged",
  "edited",
  "released",
  "skipped",
  "source",
];

export type ActionCounts = Record<UnitAction, number>;

export type PlannedUnit = {
  unitKey: string;
  title: string;
  action: UnitAction;
  /** The Unit Builder run, once one exists. */
  runId: string | null;
  startDate: string | null;
  assignmentCount: number;
  due: ResolvedDue[];
  warnings: string[];
};

export type PlannedTarget = {
  classId: string;
  name: string;
  section: string | null;
  units: PlannedUnit[];
  counts: ActionCounts;
  /** Present after confirm. `conflict`: nothing was written for this section. */
  status?: "done" | "conflict";
};

export type PlacementPlan = {
  curriculum: {
    id: string;
    title: string;
    unitCount: number;
    assignmentCount: number;
    contentHash: string;
  };
  timeZone: string;
  targets: PlannedTarget[];
  totals: ActionCounts;
  /** Pass back unchanged to confirm exactly this plan. */
  token: string;
};

export type PlacementResult = PlacementPlan & { confirmed: true; importId: string | null };

export function emptyCounts(): ActionCounts {
  return { create: 0, update: 0, unchanged: 0, edited: 0, released: 0, skipped: 0, source: 0 };
}

// ---------------------------------------------------------------------------
// Sample
// ---------------------------------------------------------------------------

/** A small, invented curriculum teachers can load to see the format. */
export const SAMPLE_CURRICULUM: CurriculumDocument = {
  format: CURRICULUM_FORMAT,
  version: CURRICULUM_VERSION,
  id: "sample-motion",
  title: "Sample: Describing Motion",
  description: "Two short invented units that show every field of the format.",
  units: [
    {
      key: "position-and-velocity",
      title: "Position and velocity",
      startOffsetDays: 0,
      objectives: [
        "Describe position, distance and displacement in words and with a number line.",
        "Calculate average velocity from a position-time table.",
      ],
      lessons: [
        { title: "Where is it?", summary: "Position and displacement along a line." },
        { title: "How fast, which way?", summary: "Average velocity from two positions and two times." },
      ],
      material: {
        title: "Reading: Position and velocity",
        body: "Position says where an object is compared with a chosen origin. Displacement is the change in position; it can be negative. Average velocity is displacement divided by the time it took.",
      },
      assignments: [
        {
          key: "number-line",
          title: "Number line practice",
          instructions: "Answer each question in a full sentence and include units.",
          points: 20,
          questions: [
            "A cart moves from 2 m to 9 m. What is its displacement?",
            "The cart then returns to 4 m. What total distance has it travelled?",
          ],
          dueOffsetDays: 3,
        },
        {
          key: "velocity-table",
          title: "Velocity from a table",
          instructions: "Use the table in the reading. Show the subtraction you did for each answer.",
          points: 30,
          questions: ["What is the average velocity between 0 s and 4 s?"],
          dueOffsetDays: 7,
        },
      ],
    },
    {
      key: "acceleration",
      title: "Acceleration",
      startOffsetDays: 14,
      material: {
        title: "Reading: Acceleration",
        body: "Acceleration is how quickly velocity changes. Speeding up, slowing down and turning are all accelerations.",
      },
      assignments: [
        {
          title: "Speeding up, slowing down",
          instructions: "Sort each situation and explain your choice in one sentence.",
          points: 25,
          questions: [
            "A bus leaves a stop. Is its acceleration in the direction of travel?",
            "The same bus brakes for a light. What changed?",
          ],
          dueOffsetDays: 5,
        },
      ],
    },
  ],
};
