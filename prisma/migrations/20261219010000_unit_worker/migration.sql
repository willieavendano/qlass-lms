ALTER TABLE "AgentRun"
  ADD COLUMN "leaseToken" TEXT,
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "reviewCompleted" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "AgentRun_kind_status_createdAt_idx" ON "AgentRun"("kind", "status", "createdAt");
CREATE INDEX "AgentRun_kind_status_leaseExpiresAt_idx" ON "AgentRun"("kind", "status", "leaseExpiresAt");
