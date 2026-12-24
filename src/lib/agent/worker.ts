import { randomUUID } from "node:crypto";
import { ClassRole, Prisma } from "@prisma/client";
import { loadAiConfig } from "@/lib/ai";
import { prisma } from "@/lib/db";
import { buildInputSchema, unitDraftsSchema, unitOutlineSchema } from "./schemas";
import { authorDrafts, planUnit, reviewDrafts } from "./unit-builder";
import { validateWorkerProvider } from "./worker-policy";
import { interruptedRuns, INTERRUPTED_UNIT_ERROR, nextUnitStep } from "./worker-state";

const LEASE_MS = 5 * 60_000;
const PROVIDER_TIMEOUT_MS = 2 * 60_000;
// Time to save a result after the slowest allowed provider call.
const SAVE_MARGIN_MS = 20_000;
const GENERATION_ERROR = "Generation failed. Check your provider settings and retry.";
const ACCESS_ERROR = "The run creator no longer has teacher access to this class.";

class LeaseLost extends Error {}
class RunError extends Error {}
class OutOfTime extends Error {}

/**
 * Claims and processes at most one queued run. Returns false when there was
 * nothing to claim.
 *
 * `deadline` (epoch ms) is for hosts that kill the process at a fixed time. No
 * provider call starts unless it can time out and be saved before then.
 * Otherwise the run goes back to the queue at its last checkpoint. Only calls
 * that never started are deferred this way, so no paid call is repeated.
 */
export async function processNextUnitRun({ deadline = Infinity } = {}): Promise<boolean> {
  const hasTimeForCall = () => deadline - Date.now() >= PROVIDER_TIMEOUT_MS + SAVE_MARGIN_MS;
  if (!hasTimeForCall()) return false;

  const now = new Date();
  await prisma.agentRun.updateMany({
    where: { kind: "UNIT_BUILD", ...interruptedRuns(now) },
    data: { status: "FAILED", error: INTERRUPTED_UNIT_ERROR, leaseToken: null, leaseExpiresAt: null },
  });

  const leaseToken = randomUUID();
  const run = await prisma.$transaction(async (tx) => {
    const candidate = await tx.agentRun.findFirst({
      where: { kind: "UNIT_BUILD", status: "PENDING" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    if (!candidate) return null;
    const step = nextUnitStep(candidate);
    const claimed = await tx.agentRun.updateMany({
      where: { id: candidate.id, status: "PENDING" },
      data: {
        status: step === "REVIEW" ? "REVIEWING" : step,
        leaseToken,
        leaseExpiresAt: new Date(Date.now() + LEASE_MS),
      },
    });
    return claimed.count ? candidate : null;
  });
  if (!run) return false;

  const owned = () => ({ id: run.id, leaseToken, leaseExpiresAt: { gt: new Date() } });
  const teacher = { userId: run.userId, role: { in: [ClassRole.OWNER, ClassRole.TEACHER] } };
  const access = {
    user: { suspended: false },
    class: { memberships: { some: teacher } },
  };
  const checkpoint = async (data: Prisma.AgentRunUpdateManyMutationInput) => {
    const result = await prisma.agentRun.updateMany({
      where: { ...owned(), ...access },
      data: { ...data, leaseExpiresAt: new Date(Date.now() + LEASE_MS) },
    });
    if (result.count) return;
    if (await prisma.agentRun.findFirst({ where: owned(), select: { id: true } })) {
      throw new RunError(ACCESS_ERROR);
    }
    throw new LeaseLost();
  };

  try {
    const input = buildInputSchema.parse(run.input);
    await checkpoint({});
    const config = async () => {
      if (!hasTimeForCall()) throw new OutOfTime();
      const cfg = await loadAiConfig(run.userId);
      if (!cfg) throw new RunError("AI is not configured. Add a provider key in Settings and retry.");
      const error = validateWorkerProvider(cfg);
      if (error) throw new RunError(error);
      const model = `${cfg.provider}:${cfg.model}`;
      await checkpoint({ model });
      return {
        ...cfg,
        generation: {
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
          rejectRedirects: true,
        },
      };
    };

    let outline;
    if (run.outline == null) {
      outline = await planUnit(await config(), input);
      await checkpoint({ outline, status: "AUTHORING" });
    } else {
      outline = unitOutlineSchema.parse(run.outline);
    }

    let drafts;
    if (run.drafts == null) {
      const memory = await prisma.courseMemory.findUnique({ where: { classId: run.classId } });
      drafts = await authorDrafts(await config(), input, outline, memory?.summary);
      if (drafts.assignments.length !== input.assignmentCount) {
        throw new RunError("The provider returned the wrong number of assignments. Retry to regenerate the drafts.");
      }
      await checkpoint({ drafts, status: "REVIEWING" });
    } else {
      drafts = unitDraftsSchema.parse(run.drafts);
    }

    if (!run.reviewCompleted && run.review == null) {
      const cfg = await config();
      // Advisory review errors still leave the authored drafts ready for teacher review.
      const review = await reviewDrafts(cfg, input, outline, drafts).catch(() => null);
      await checkpoint({ reviewCompleted: true, ...(review ? { review } : {}) });
    }

    await checkpoint({});
    await prisma.$transaction(async (tx) => {
      const ownedRun = await tx.agentRun.findFirst({
        where: owned(),
        select: { updatedAt: true },
      });
      if (!ownedRun) throw new LeaseLost();
      const version = new Date(Math.max(Date.now(), ownedRun.updatedAt.getTime() + 1));
      const result = await tx.agentRun.updateMany({
        where: { ...owned(), ...access },
        data: { status: "REVIEW", updatedAt: version, leaseToken: null, leaseExpiresAt: null, error: null },
      });
      if (!result.count) throw new RunError(ACCESS_ERROR);
      await tx.unitRevision.create({
        data: { runId: run.id, editorId: run.userId, version, drafts },
      });
    });

    const objectives = outline.objectives.join("; ");
    await prisma.courseMemory.upsert({
      where: { classId: run.classId },
      create: {
        classId: run.classId,
        gradeLevel: input.gradeLevel,
        standards: input.standards,
        subject: input.topic,
        summary: `Unit drafted: ${outline.title}. Objectives: ${objectives}`,
      },
      update: { summary: `Latest unit: ${outline.title}. Objectives: ${objectives}` },
    }).catch(() => console.error("[unit-worker] Could not update course memory"));
  } catch (error) {
    if (error instanceof OutOfTime) {
      await prisma.agentRun.updateMany({
        where: owned(),
        data: { status: "PENDING", leaseToken: null, leaseExpiresAt: null },
      });
    } else if (!(error instanceof LeaseLost)) {
      await prisma.agentRun.updateMany({
        where: owned(),
        data: {
          status: "FAILED",
          error: error instanceof RunError ? error.message : GENERATION_ERROR,
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
    }
  }
  return true;
}
