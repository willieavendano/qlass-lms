/**
 * Server half of curriculum import: authorization, the dry-run plan, and the
 * idempotent confirm that writes private Unit Builder runs.
 *
 * What confirm may write: CurriculumImport, CurriculumPlacement, AgentRun
 * (kind MANUAL_UNIT, status REVIEW) and UnitRevision. It never creates posts,
 * notifications or grades and never calls out to another service.
 */
import { createHash } from "node:crypto";
import { ClassRole, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assignmentDraftSchema, materialDraftSchema, unitOutlineSchema } from "@/lib/agent/schemas";
import {
  CURRICULUM_FORMAT,
  CURRICULUM_LIMITS,
  CURRICULUM_VERSION,
  emptyCounts,
  findUnknownOverrides,
  parseCurriculum,
  placementRequestSchema,
  resolveUnit,
  savedUnitsCurriculumId,
  type CurriculumDocument,
  type CurriculumIssue,
  type CurriculumUnit,
  type PlacedUnitDrafts,
  type PlacementPlan,
  type PlacementResult,
  type PlacementTarget,
  type PlannedTarget,
  type PlannedUnit,
  type ResolvedUnit,
  type UnitAction,
} from "@/lib/curriculum";

/** Runs created here are teacher-written, so they use the manual kind. */
export const CURRICULUM_RUN_KIND = "MANUAL_UNIT";

const TEACHER_ROLES = [ClassRole.OWNER, ClassRole.TEACHER];

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

/** JSON with object keys sorted, so equal values always hash the same. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export function hashOf(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

/** Fingerprint of everything a placement writes into a run. */
export function placedContentHash(unit: Pick<ResolvedUnit, "title" | "outline" | "drafts">): string {
  return hashOf({ title: unit.title, outline: unit.outline, drafts: unit.drafts });
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class CurriculumRequestError extends Error {
  constructor(
    readonly status: 400 | 403 | 409,
    message: string,
    readonly issues?: CurriculumIssue[]
  ) {
    super(message);
    this.name = "CurriculumRequestError";
  }
}

class TargetConflict extends Error {}

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

export type TargetClass = { id: string; name: string; section: string | null };

/** Every active class this user teaches: the only places they may import into. */
export async function listTargetClasses(userId: string): Promise<TargetClass[]> {
  const memberships = await prisma.classMembership.findMany({
    where: { userId, role: { in: TEACHER_ROLES }, class: { archived: false } },
    select: { class: { select: { id: true, name: true, section: true } } },
  });
  return memberships
    .map((m) => m.class)
    .sort((a, b) => a.name.localeCompare(b.name) || (a.section ?? "").localeCompare(b.section ?? ""));
}

async function authorizeTargets(userId: string, classIds: string[]): Promise<Map<string, TargetClass>> {
  const memberships = await prisma.classMembership.findMany({
    where: {
      userId,
      classId: { in: classIds },
      role: { in: TEACHER_ROLES },
      class: { archived: false },
    },
    select: { class: { select: { id: true, name: true, section: true } } },
  });
  const allowed = new Map(memberships.map((m) => [m.class.id, m.class]));
  // One message for unknown, archived and not-a-teacher, so ids cannot be probed.
  if (classIds.some((id) => !allowed.has(id))) {
    throw new CurriculumRequestError(403, "You can only place a curriculum into active classes you teach.");
  }
  return allowed;
}

// ---------------------------------------------------------------------------
// Planning (pure)
// ---------------------------------------------------------------------------

export type ExistingPlacement = {
  id: string;
  classId: string;
  unitKey: string;
  runId: string;
  draftsHash: string;
  runVersion: Date;
  /** Null when the run row no longer exists. */
  run: { status: string; updatedAt: Date } | null;
};

type Work = {
  planned: PlannedUnit;
  resolved: ResolvedUnit;
  contentHash: string;
  existing: ExistingPlacement | null;
};

export function decideAction(
  curriculumId: string,
  classId: string,
  resolved: ResolvedUnit,
  contentHash: string,
  existing: ExistingPlacement | null
): UnitAction {
  if (resolved.skipped) return "skipped";
  if (curriculumId === savedUnitsCurriculumId(classId)) return "source";
  if (!existing || !existing.run) return "create";
  if (existing.run.status !== "REVIEW") return "released";
  if (existing.draftsHash === contentHash) return "unchanged";
  if (existing.run.updatedAt.getTime() !== existing.runVersion.getTime()) return "edited";
  return "update";
}

/** Plan one section. Pure: the caller supplies what already exists there. */
export function planTarget(
  document: CurriculumDocument,
  target: PlacementTarget,
  timeZone: string,
  existing: ExistingPlacement[]
): Work[] {
  const byUnit = new Map(
    existing.filter((p) => p.classId === target.classId).map((p) => [p.unitKey, p])
  );
  return document.units.map((unit: CurriculumUnit) => {
    const resolved = resolveUnit(unit, target, timeZone);
    const contentHash = placedContentHash(resolved);
    const prior = byUnit.get(unit.key) ?? null;
    const action = decideAction(document.id, target.classId, resolved, contentHash, prior);
    return {
      resolved,
      contentHash,
      existing: prior,
      planned: {
        unitKey: unit.key,
        title: unit.title,
        action,
        runId: prior?.run ? prior.runId : null,
        startDate: resolved.startDate,
        assignmentCount: unit.assignments.length,
        due: resolved.due,
        warnings: action === "create" || action === "update" ? resolved.warnings : [],
      },
    };
  });
}

function countActions(units: PlannedUnit[]) {
  const counts = emptyCounts();
  for (const unit of units) counts[unit.action] += 1;
  return counts;
}

// ---------------------------------------------------------------------------
// Preview and confirm
// ---------------------------------------------------------------------------

type Prepared = {
  document: CurriculumDocument;
  documentHash: string;
  timeZone: string;
  targets: { target: PlacementTarget; info: TargetClass; work: Work[] }[];
  plan: PlacementPlan;
};

async function loadExisting(classIds: string[], curriculumKey: string): Promise<ExistingPlacement[]> {
  const placements = await prisma.curriculumPlacement.findMany({
    where: { classId: { in: classIds }, curriculumKey },
    select: { id: true, classId: true, unitKey: true, runId: true, draftsHash: true, runVersion: true },
  });
  if (!placements.length) return [];
  const runs = await prisma.agentRun.findMany({
    where: { id: { in: placements.map((p) => p.runId) } },
    select: { id: true, classId: true, status: true, updatedAt: true },
  });
  const byId = new Map(runs.map((run) => [run.id, run]));
  return placements.map((p) => {
    const run = byId.get(p.runId);
    // A run that somehow sits in another class is treated as missing.
    return {
      ...p,
      run: run && run.classId === p.classId ? { status: run.status, updatedAt: run.updatedAt } : null,
    };
  });
}

async function prepare(userId: string, body: unknown): Promise<Prepared> {
  const request = placementRequestSchema.safeParse(body);
  if (!request.success) {
    throw new CurriculumRequestError(
      400,
      "Check the sections and dates.",
      request.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }))
    );
  }
  const parsed = parseCurriculum(request.data.document);
  if (!parsed.ok) {
    throw new CurriculumRequestError(400, "The curriculum file is not valid.", parsed.issues);
  }
  const { document } = parsed;
  const { timeZone, targets } = request.data;
  const unknown = findUnknownOverrides(document, targets);
  if (unknown.length) {
    throw new CurriculumRequestError(400, "An override names something the curriculum does not have.", unknown);
  }

  const classIds = targets.map((t) => t.classId);
  const allowed = await authorizeTargets(userId, classIds);
  const existing = await loadExisting(classIds, document.id);

  const prepared = targets.map((target) => ({
    target,
    info: allowed.get(target.classId)!,
    work: planTarget(document, target, timeZone, existing),
  }));
  const planned: PlannedTarget[] = prepared.map(({ info, work }) => {
    const units = work.map((w) => w.planned);
    return { classId: info.id, name: info.name, section: info.section, units, counts: countActions(units) };
  });
  const totals = emptyCounts();
  for (const target of planned) {
    for (const unit of target.units) totals[unit.action] += 1;
  }
  const documentHash = hashOf(document);
  const token = hashOf({
    documentHash,
    timeZone,
    userId,
    targets: prepared.map(({ info, work }) => ({
      classId: info.id,
      units: work.map((w) => [w.planned.unitKey, w.planned.action, w.contentHash, w.planned.runId]),
    })),
  });

  return {
    document,
    documentHash,
    timeZone,
    targets: prepared,
    plan: {
      curriculum: {
        id: document.id,
        title: document.title,
        unitCount: document.units.length,
        assignmentCount: document.units.reduce((n, unit) => n + unit.assignments.length, 0),
        contentHash: documentHash,
      },
      timeZone,
      targets: planned,
      totals,
      token,
    },
  };
}

/** Dry run. Reads only; writes nothing. */
export async function previewPlacement(userId: string, body: unknown): Promise<PlacementPlan> {
  return (await prepare(userId, body)).plan;
}

function runInput(document: CurriculumDocument, resolved: ResolvedUnit, importId: string) {
  return {
    topic: resolved.title,
    assignmentCount: resolved.drafts.assignments.length,
    curriculum: {
      id: document.id,
      title: document.title,
      unitKey: resolved.unitKey,
      importId,
    },
  };
}

async function placeTarget(
  userId: string,
  document: CurriculumDocument,
  importId: string,
  classId: string,
  work: Work[]
): Promise<Map<string, string>> {
  const runIds = new Map<string, string>();
  await prisma.$transaction(
    async (tx) => {
      for (const { planned, resolved, contentHash, existing } of work) {
        const drafts = resolved.drafts as unknown as Prisma.InputJsonValue;
        const input = runInput(document, resolved, importId);
        if (planned.action === "create") {
          const version = new Date();
          const run = await tx.agentRun.create({
            data: {
              classId,
              userId,
              kind: CURRICULUM_RUN_KIND,
              status: "REVIEW",
              input,
              ...(resolved.outline ? { outline: resolved.outline } : {}),
              drafts,
              updatedAt: version,
              revisions: { create: { version, editorId: userId, drafts } },
            },
            select: { id: true },
          });
          const placement = { importId, runId: run.id, draftsHash: contentHash, runVersion: version, placedById: userId };
          if (existing) {
            await tx.curriculumPlacement.update({ where: { id: existing.id }, data: placement });
          } else {
            await tx.curriculumPlacement.create({
              data: { ...placement, classId, curriculumKey: document.id, unitKey: resolved.unitKey },
            });
          }
          runIds.set(resolved.unitKey, run.id);
        } else if (planned.action === "update" && existing) {
          // Same optimistic lock the editor uses: only the version we planned
          // against may be replaced, and only while the run is still private.
          const version = new Date(Math.max(Date.now(), existing.runVersion.getTime() + 1));
          const saved = await tx.agentRun.updateMany({
            where: { id: existing.runId, classId, status: "REVIEW", updatedAt: existing.runVersion },
            data: {
              drafts,
              input,
              outline: resolved.outline ?? Prisma.DbNull,
              review: Prisma.DbNull,
              updatedAt: version,
            },
          });
          if (!saved.count) throw new TargetConflict();
          await tx.unitRevision.create({
            data: { runId: existing.runId, version, editorId: userId, drafts },
          });
          await tx.curriculumPlacement.update({
            where: { id: existing.id },
            data: { importId, draftsHash: contentHash, runVersion: version, placedById: userId },
          });
          runIds.set(resolved.unitKey, existing.runId);
        }
      }
    },
    { maxWait: 10_000, timeout: 30_000 }
  );
  return runIds;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Write the plan the teacher previewed. `token` must be the one preview
 * returned; if anything it covers has changed since, nothing is written.
 *
 * Each section is one transaction. A section that loses a race is reported
 * as `conflict` with nothing written; the others still complete. Running the
 * same confirm again is safe: finished units come back as `unchanged`.
 */
export async function confirmPlacement(
  userId: string,
  body: unknown,
  token: string
): Promise<PlacementResult> {
  const prepared = await prepare(userId, body);
  if (prepared.plan.token !== token) {
    throw new CurriculumRequestError(
      409,
      "Something changed since the preview. Run the preview again before confirming."
    );
  }

  const hasWork = prepared.plan.totals.create + prepared.plan.totals.update > 0;
  let importId: string | null = null;
  if (hasWork) {
    const { document, documentHash } = prepared;
    const saved = await prisma.curriculumImport.upsert({
      where: { ownerId_contentHash: { ownerId: userId, contentHash: documentHash } },
      create: {
        ownerId: userId,
        curriculumKey: document.id,
        title: document.title,
        formatVersion: document.version,
        contentHash: documentHash,
        document: document as unknown as Prisma.InputJsonValue,
      },
      update: {},
      select: { id: true },
    });
    importId = saved.id;
  }

  const targets: PlannedTarget[] = [];
  for (let index = 0; index < prepared.targets.length; index += 1) {
    const { info, work } = prepared.targets[index];
    const planned = prepared.plan.targets[index];
    const needsWrite = work.some((w) => w.planned.action === "create" || w.planned.action === "update");
    if (!needsWrite || !importId) {
      targets.push({ ...planned, status: "done" });
      continue;
    }
    try {
      const runIds = await placeTarget(userId, prepared.document, importId, info.id, work);
      targets.push({
        ...planned,
        status: "done",
        units: planned.units.map((unit) => ({ ...unit, runId: runIds.get(unit.unitKey) ?? unit.runId })),
      });
    } catch (error) {
      if (!(error instanceof TargetConflict) && !isUniqueViolation(error)) throw error;
      targets.push({ ...planned, status: "conflict" });
    }
  }

  return { ...prepared.plan, targets, confirmed: true, importId };
}

// ---------------------------------------------------------------------------
// Reuse: earlier imports and a class's saved units
// ---------------------------------------------------------------------------

export type ImportSummary = {
  id: string;
  curriculumKey: string;
  title: string;
  unitCount: number;
  createdAt: string;
};

/** The caller's own recent uploads, newest first. */
export async function listImports(userId: string): Promise<ImportSummary[]> {
  const rows = await prisma.curriculumImport.findMany({
    where: { ownerId: userId },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, curriculumKey: true, title: true, createdAt: true, document: true },
  });
  return rows.map((row) => {
    const units = (row.document as { units?: unknown } | null)?.units;
    return {
      id: row.id,
      curriculumKey: row.curriculumKey,
      title: row.title,
      unitCount: Array.isArray(units) ? units.length : 0,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

/** One of the caller's own uploads, or null. Never another teacher's. */
export async function loadImportDocument(userId: string, importId: string): Promise<CurriculumDocument | null> {
  const row = await prisma.curriculumImport.findFirst({
    where: { id: importId, ownerId: userId },
    select: { document: true },
  });
  if (!row) return null;
  const parsed = parseCurriculum(row.document);
  return parsed.ok ? parsed.document : null;
}

const savedDraftsSchema = z.object({
  assignments: z
    .array(assignmentDraftSchema.extend({ dueDate: z.string().datetime({ offset: true }).optional() }))
    .min(1)
    .max(8),
  material: materialDraftSchema,
});

type SavedRun = { id: string; input: unknown; outline: unknown; drafts: unknown };

/** Turn saved Unit Builder runs into a curriculum document. Pure. */
export function savedUnitsDocument(
  source: { id: string; name: string; section: string | null },
  runs: SavedRun[]
): CurriculumDocument | null {
  const units: CurriculumUnit[] = [];
  for (const run of runs) {
    const drafts = savedDraftsSchema.safeParse(run.drafts);
    if (!drafts.success) continue;
    const outline = unitOutlineSchema.safeParse(run.outline);
    const topic = (run.input as { topic?: unknown } | null)?.topic;
    const title =
      (outline.success ? outline.data.title : "") ||
      (typeof topic === "string" ? topic.trim() : "") ||
      drafts.data.material.title;
    const unit: PlacedUnitDrafts & Record<string, unknown> = {
      key: `u-${run.id.toLowerCase().replace(/[^a-z0-9._-]/g, "-")}`.slice(0, 64),
      title: title.slice(0, 200),
      ...(outline.success
        ? { objectives: outline.data.objectives.slice(0, 12), lessons: outline.data.lessons.slice(0, 20) }
        : {}),
      material: drafts.data.material,
      assignments: drafts.data.assignments.map((a) => ({
        title: a.title,
        instructions: a.instructions,
        points: a.points,
        questions: a.questions,
        ...(a.dueDate ? { dueDate: new Date(a.dueDate).toISOString() } : {}),
      })),
    };
    units.push(unit as unknown as CurriculumUnit);
  }
  if (!units.length) return null;
  const label = source.section ? `${source.name} (${source.section})` : source.name;
  const parsed = parseCurriculum({
    format: CURRICULUM_FORMAT,
    version: CURRICULUM_VERSION,
    id: savedUnitsCurriculumId(source.id),
    title: `Saved units from ${label}`.slice(0, 200),
    units,
  });
  return parsed.ok ? parsed.document : null;
}

/** This class's saved units (hidden drafts and released) as a curriculum. */
export async function loadSavedUnitsDocument(classId: string): Promise<CurriculumDocument | null> {
  const source = await prisma.class.findUnique({
    where: { id: classId },
    select: { id: true, name: true, section: true },
  });
  if (!source) return null;
  const runs = await prisma.agentRun.findMany({
    where: { classId, status: { in: ["REVIEW", "PUBLISHED"] } },
    orderBy: { createdAt: "asc" },
    take: CURRICULUM_LIMITS.units,
    select: { id: true, input: true, outline: true, drafts: true },
  });
  return savedUnitsDocument(source, runs);
}
