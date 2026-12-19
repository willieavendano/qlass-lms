import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireTeacherInClass } from "@/lib/permissions";
import { assignmentDraftSchema, materialDraftSchema } from "@/lib/agent/schemas";

export const PRINTABLE_RUN_STATUSES = ["REVIEW", "PUBLISHED"] as const;
export type PrintableRunStatus = (typeof PRINTABLE_RUN_STATUSES)[number];

export function isPrintableRunStatus(status: unknown): status is PrintableRunStatus {
  return (
    typeof status === "string" &&
    (PRINTABLE_RUN_STATUSES as readonly string[]).includes(status)
  );
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_SCHEMA = z.string().datetime({ offset: true });

/** Verify a YYYY-MM-DD string represents an actual calendar date (rejects e.g. 2026-02-30). */
export function isValidCalendarDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

/**
 * Optional date field accepted by print query params and assignment drafts.
 * Blank strings and null normalize to undefined; non-empty values must be either
 * a valid calendar date (YYYY-MM-DD) or an ISO-8601 datetime with timezone.
 */
export const optionalPrintDateSchema = z.preprocess(
  (value) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value === "string" && value.trim() === "") return undefined;
    return typeof value === "string" ? value.trim() : value;
  },
  z
    .string()
    .refine(
      (value) => isValidCalendarDate(value) || ISO_DATETIME_SCHEMA.safeParse(value).success,
      { message: "Use an ISO date (YYYY-MM-DD) or ISO timestamp." }
    )
    .optional()
);

export const printQuerySchema = z.object({
  version: ISO_DATETIME_SCHEMA,
  date: optionalPrintDateSchema,
  dueDate: optionalPrintDateSchema,
});
export type PrintQuery = z.infer<typeof printQuerySchema>;

export const printableAssignmentSchema = assignmentDraftSchema.extend({
  dueDate: optionalPrintDateSchema,
});

export const printableDraftsSchema = z.object({
  assignments: z.array(printableAssignmentSchema).min(1).max(8),
  material: materialDraftSchema,
});
export type PrintableDrafts = z.infer<typeof printableDraftsSchema>;

/** Minimal outline title extraction — intentionally discards AI objectives and lesson notes. */
const outlineTitleOnlySchema = z.object({
  title: z.string().trim().min(1),
});

export type InlineSpan =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "italic"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; label: string; url: string };

export type ReadableBlock =
  | { kind: "heading"; level: 2 | 3; spans: InlineSpan[] }
  | { kind: "paragraph"; spans: InlineSpan[] }
  | { kind: "unordered-list"; items: InlineSpan[][] }
  | { kind: "ordered-list"; items: InlineSpan[][] };

export type PrintableAssignment = {
  index: number;
  title: string;
  instructionBlocks: ReadableBlock[];
  points: number;
  dueDate: string | null;
  questions: Array<{
    index: number;
    promptSpans: InlineSpan[];
    workspaceLines: number;
  }>;
};

/**
 * Strictly student-facing printable packet DTO.
 * Contains no AI review, outline notes, run IDs, draft status, teacher info,
 * join codes, or internal metadata.
 */
export type PrintableLessonPacket = {
  className: string;
  classSection: string | null;
  unitTitle: string;
  totalPoints: number;
  lessonDate: string | null;
  dueDate: string | null;
  material: {
    title: string;
    blocks: ReadableBlock[];
  };
  assignments: PrintableAssignment[];
};

/** Screen-only teacher metadata rendered outside the printed packet surface. */
export type PrintablePacketMeta = {
  classId: string;
  status: PrintableRunStatus;
  savedAtIso: string;
};

export type LoadPrintableLessonErrorCode =
  | "FORBIDDEN"
  | "INVALID_VERSION"
  | "INVALID_DATE"
  | "REVISION_NOT_FOUND"
  | "INVALID_DRAFTS";

export type LoadPrintableLessonResult =
  | {
      ok: true;
      packet: PrintableLessonPacket;
      meta: PrintablePacketMeta;
    }
  | {
      ok: false;
      status: 400 | 403 | 404 | 422;
      code: LoadPrintableLessonErrorCode;
      message: string;
    };

/** Build the canonical print URL for an exact saved Unit Builder revision. */
export function buildLessonPrintHref(
  classId: string,
  runId: string,
  updatedAt: Date | string,
  options?: { date?: string; dueDate?: string }
): string {
  const versionIso =
    updatedAt instanceof Date ? updatedAt.toISOString() : updatedAt;
  const params = new URLSearchParams({ version: versionIso });
  if (options?.date) params.set("date", options.date);
  if (options?.dueDate) params.set("dueDate", options.dueDate);
  return `/class/${encodeURIComponent(classId)}/print/${encodeURIComponent(runId)}?${params.toString()}`;
}

/** Format a validated YYYY-MM-DD or ISO datetime deterministically in UTC for printed handouts. */
export function formatPacketDate(value: string): string {
  const match = ISO_DATE_RE.exec(value.trim());
  const date = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

// A late-evening local deadline can fall on the following UTC day.
export function formatDueDate(value: string, timeZone = "UTC"): string {
  if (isValidCalendarDate(value)) return formatPacketDate(value);
  const options: Intl.DateTimeFormatOptions = {
    month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  };
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(new Date(value));
  } catch {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(value));
  }
}

/** Format a revision timestamp for the screen-only teacher toolbar. */
export function formatSavedTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const INLINE_TOKEN_RE =
  /\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*\*([^*]+)\*\*|`([^`]+)`|\*([^*\n]+)\*/g;

/**
 * Parse lightweight inline markdown into safe React-ready tokens.
 * Raw HTML is never interpreted; non-http(s) link schemes degrade to plain text.
 */
export function parseInlineSpans(text: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  let cursor = 0;

  for (const match of Array.from(text.matchAll(INLINE_TOKEN_RE))) {
    const index = match.index ?? 0;
    if (index > cursor) {
      spans.push({ kind: "text", text: text.slice(cursor, index) });
    }

    const [, linkLabel, linkUrl, boldText, codeText, italicText] = match;
    if (linkLabel !== undefined && linkUrl !== undefined) {
      if (isSafeHttpUrl(linkUrl)) {
        spans.push({ kind: "link", label: linkLabel, url: linkUrl });
      } else {
        spans.push({ kind: "text", text: linkLabel });
      }
    } else if (boldText !== undefined) {
      spans.push({ kind: "bold", text: boldText });
    } else if (codeText !== undefined) {
      spans.push({ kind: "code", text: codeText });
    } else if (italicText !== undefined) {
      spans.push({ kind: "italic", text: italicText });
    }

    cursor = index + match[0].length;
  }

  if (cursor < text.length) {
    spans.push({ kind: "text", text: text.slice(cursor) });
  }

  return spans.length > 0 ? spans : [{ kind: "text", text }];
}

/** Avoid repeating the material title right beneath an identical unit masthead title. */
export function shouldShowMaterialHeading(
  packet: Pick<PrintableLessonPacket, "unitTitle" | "material">
): boolean {
  return (
    packet.material.title.trim().toLowerCase() !==
    packet.unitTitle.trim().toLowerCase()
  );
}

const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const UNORDERED_ITEM_RE = /^(?:[-*•])\s+(.+)$/;
const ORDERED_ITEM_RE = /^\d+[.)]\s+(.+)$/;

/**
 * Parse plain text or lightweight markdown into structured student-readable blocks.
 * Never outputs raw HTML.
 */
export function parseReadableBlocks(raw: string): ReadableBlock[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReadableBlock[] = [];

  let paragraphLines: string[] = [];
  let unorderedItems: InlineSpan[][] = [];
  let orderedItems: InlineSpan[][] = [];

  function flushParagraph() {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.join(" ").trim();
    if (joined) {
      blocks.push({ kind: "paragraph", spans: parseInlineSpans(joined) });
    }
    paragraphLines = [];
  }

  function flushUnordered() {
    if (unorderedItems.length === 0) return;
    blocks.push({ kind: "unordered-list", items: unorderedItems });
    unorderedItems = [];
  }

  function flushOrdered() {
    if (orderedItems.length === 0) return;
    blocks.push({ kind: "ordered-list", items: orderedItems });
    orderedItems = [];
  }

  function flushAll() {
    flushParagraph();
    flushUnordered();
    flushOrdered();
  }

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushAll();
      continue;
    }

    const heading = HEADING_RE.exec(trimmed);
    if (heading) {
      flushAll();
      const level = heading[1].length <= 2 ? 2 : 3;
      blocks.push({
        kind: "heading",
        level,
        spans: parseInlineSpans(heading[2].trim()),
      });
      continue;
    }

    const unordered = UNORDERED_ITEM_RE.exec(trimmed);
    if (unordered) {
      flushParagraph();
      flushOrdered();
      unorderedItems.push(parseInlineSpans(unordered[1].trim()));
      continue;
    }

    const ordered = ORDERED_ITEM_RE.exec(trimmed);
    if (ordered) {
      flushParagraph();
      flushUnordered();
      orderedItems.push(parseInlineSpans(ordered[1].trim()));
      continue;
    }

    flushUnordered();
    flushOrdered();
    paragraphLines.push(trimmed);
  }

  flushAll();
  return blocks;
}

const EXTENDED_WORKSPACE_CUE_RE =
  /\b(explain|justify|derive|show your work|compare|contrast|evaluate|describe|sketch|graph|diagram|prove|calculate|support your)\b/i;

/** Estimate a comfortable number of ruled handwriting lines for a question prompt. */
export function estimateWorkspaceLines(question: string): number {
  const trimmed = question.trim();
  const hasExtendedCue = EXTENDED_WORKSPACE_CUE_RE.test(trimmed);
  const questionMarks = (trimmed.match(/\?/g) ?? []).length;

  if (trimmed.length >= 180 || questionMarks >= 2) return 7;
  if (trimmed.length >= 100 || hasExtendedCue) return 6;
  return 4;
}

export function parsePrintSearchParams(
  searchParams?: Record<string, string | string[] | undefined>
):
  | { ok: true; data: PrintQuery }
  | { ok: false; code: "INVALID_VERSION" | "INVALID_DATE"; message: string } {
  const rawVersion = searchParams?.version;
  const rawDate = searchParams?.date;
  const rawDueDate = searchParams?.dueDate;

  if (Array.isArray(rawVersion) || typeof rawVersion !== "string" || !rawVersion.trim()) {
    return {
      ok: false,
      code: "INVALID_VERSION",
      message:
        "This print link is missing a valid saved revision timestamp. Reopen the unit in Unit Builder and use its Print button.",
    };
  }

  if (Array.isArray(rawDate) || Array.isArray(rawDueDate)) {
    return {
      ok: false,
      code: "INVALID_DATE",
      message: "Optional date parameters must each appear at most once in YYYY-MM-DD format.",
    };
  }

  const parsed = printQuerySchema.safeParse({
    version: rawVersion.trim(),
    date: rawDate,
    dueDate: rawDueDate,
  });

  if (!parsed.success) {
    const versionIssue = parsed.error.issues.some((issue) => issue.path[0] === "version");
    if (versionIssue) {
      return {
        ok: false,
        code: "INVALID_VERSION",
        message:
          "This print link has an invalid revision timestamp. Reopen the unit in Unit Builder and try again.",
      };
    }
    return {
      ok: false,
      code: "INVALID_DATE",
      message:
        "One of the optional date parameters is invalid. Use YYYY-MM-DD (for example, 2026-10-15).",
    };
  }

  return { ok: true, data: parsed.data };
}

/**
 * Pure student-facing packet builder. Accepts already-validated drafts and minimal
 * class metadata and returns a clean PrintableLessonPacket with no teacher-only fields.
 */
export function buildPrintableLessonPacket(input: {
  className: string;
  classSection?: string | null;
  drafts: PrintableDrafts;
  outlineTitle?: string | null;
  timeZone?: string;
  lessonDate?: string | null;
  dueDate?: string | null;
}): PrintableLessonPacket {
  const parsedDrafts = printableDraftsSchema.parse(input.drafts);
  const unitTitle = input.outlineTitle?.trim() || parsedDrafts.material.title;
  const formattedLessonDate = input.lessonDate ? formatPacketDate(input.lessonDate) : null;
  const formattedPacketDueDate = input.dueDate
    ? formatDueDate(input.dueDate, input.timeZone)
    : null;

  const assignments: PrintableAssignment[] = parsedDrafts.assignments.map((assignment, index) => ({
    index: index + 1,
    title: assignment.title,
    instructionBlocks: parseReadableBlocks(assignment.instructions),
    points: assignment.points,
    dueDate: assignment.dueDate ? formatDueDate(assignment.dueDate, input.timeZone) : null,
    questions: assignment.questions.map((prompt, qIndex) => ({
      index: qIndex + 1,
      promptSpans: parseInlineSpans(prompt),
      workspaceLines: estimateWorkspaceLines(prompt),
    })),
  }));

  const totalPoints = assignments.reduce((sum, item) => sum + item.points, 0);

  return {
    className: input.className.trim(),
    classSection: input.classSection?.trim() || null,
    unitTitle,
    totalPoints,
    lessonDate: formattedLessonDate,
    dueDate: formattedPacketDueDate,
    material: {
      title: parsedDrafts.material.title,
      blocks: parseReadableBlocks(parsedDrafts.material.body),
    },
    assignments,
  };
}

/**
 * Server loader enforcing:
 * 1. Current OWNER/TEACHER ClassMembership in `classId`
 * 2. Valid ISO `version` query parameter (and optional Zod-validated dates)
 * 3. Exact `classId` + `runId` + `updatedAt` match on `AgentRun` with status REVIEW or PUBLISHED
 * 4. Strict student-facing projection (never queries or returns review, notes, or sensitive fields)
 */
export async function loadPrintableLessonPacket(params: {
  userId: string;
  classId: string;
  runId: string;
  searchParams?: Record<string, string | string[] | undefined>;
}): Promise<LoadPrintableLessonResult> {
  const { userId, classId, runId, searchParams } = params;

  const membership = await requireTeacherInClass(userId, classId);
  if (!membership) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Only class teachers can open printable lesson packets for this class.",
    };
  }

  const query = parsePrintSearchParams(searchParams);
  if (!query.ok) {
    return {
      ok: false,
      status: 400,
      code: query.code,
      message: query.message,
    };
  }

  const expectedUpdatedAt = new Date(query.data.version);
  const run = await prisma.agentRun.findFirst({
    where: {
      id: runId,
      classId,
      status: { in: [...PRINTABLE_RUN_STATUSES] },
      updatedAt: expectedUpdatedAt,
    },
    select: {
      id: true,
      classId: true,
      status: true,
      updatedAt: true,
      drafts: true,
      outline: true,
      class: {
        select: {
          id: true,
          name: true,
          section: true,
        },
      },
    },
  });

  if (
    !run ||
    run.id !== runId ||
    run.classId !== classId ||
    !isPrintableRunStatus(run.status) ||
    !(run.updatedAt instanceof Date) ||
    run.updatedAt.getTime() !== expectedUpdatedAt.getTime()
  ) {
    return {
      ok: false,
      status: 404,
      code: "REVISION_NOT_FOUND",
      message:
        "This exact saved revision is unavailable. It may have changed since this link was created, or the unit is not in Review or Released status.",
    };
  }

  const parsedDrafts = printableDraftsSchema.safeParse(run.drafts);
  if (!parsedDrafts.success) {
    return {
      ok: false,
      status: 422,
      code: "INVALID_DRAFTS",
      message:
        "This saved unit revision is incomplete and cannot be formatted for printing. Reopen it in Unit Builder and save all required fields.",
    };
  }

  const outlineTitle = outlineTitleOnlySchema.safeParse(run.outline);
  const tz = searchParams?.tz;
  const packet = buildPrintableLessonPacket({
    timeZone: typeof tz === "string" ? tz : undefined,
    className: run.class.name,
    classSection: run.class.section,
    drafts: parsedDrafts.data,
    outlineTitle: outlineTitle.success ? outlineTitle.data.title : null,
    lessonDate: query.data.date ?? null,
    dueDate: query.data.dueDate ?? null,
  });

  return {
    ok: true,
    packet,
    meta: {
      classId: run.classId,
      status: run.status,
      savedAtIso: run.updatedAt.toISOString(),
    },
  };
}
