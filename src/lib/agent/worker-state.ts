import type { Prisma } from "@prisma/client";

export const ACTIVE_UNIT_STATUSES = ["PLANNING", "AUTHORING", "REVIEWING"];
export const INTERRUPTED_UNIT_ERROR = "Generation was interrupted. Retry to continue from the last saved step.";

export function interruptedRuns(now: Date): Prisma.AgentRunWhereInput {
  return {
    status: { in: ACTIVE_UNIT_STATUSES },
    OR: [{ leaseExpiresAt: { lte: now } }, { leaseExpiresAt: null }],
  };
}

export function nextUnitStep(run: {
  outline: unknown;
  drafts: unknown;
  review: unknown;
  reviewCompleted: boolean;
}) {
  if (run.outline == null) return "PLANNING";
  if (run.drafts == null) return "AUTHORING";
  if (!run.reviewCompleted && run.review == null) return "REVIEWING";
  return "REVIEW";
}
