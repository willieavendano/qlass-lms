ALTER TABLE "Grade" ADD COLUMN "returnedSnapshot" JSONB;

-- The legacy grader retained returnedAt on subsequent private edits.
-- Only a currently returned submission is unambiguous enough to migrate.
UPDATE "Grade" g SET "returnedSnapshot" = jsonb_build_object(
    'points', g."points", 'maxPoints', g."maxPoints", 'feedback', g."feedback"
)
FROM "Submission" s WHERE g."submissionId" = s."id"
  AND g."returnedAt" IS NOT NULL AND s."status" = 'RETURNED';

ALTER TABLE "AgentRun" ADD COLUMN "publication" JSONB;
CREATE TABLE "UnitRevision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "editorId" TEXT NOT NULL,
    "version" TIMESTAMP(3) NOT NULL,
    "drafts" JSONB NOT NULL,
    CONSTRAINT "UnitRevision_runId_fkey" FOREIGN KEY ("runId")
      REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "UnitRevision_runId_version_key" ON "UnitRevision"("runId", "version");
INSERT INTO "UnitRevision" ("id", "runId", "editorId", "version", "drafts")
SELECT 'original-' || "id", "id", "userId", "updatedAt", "drafts"
FROM "AgentRun" WHERE "status" = 'REVIEW' AND "drafts" IS NOT NULL;

-- Old notifications could contain a score written before release.
UPDATE "Notification" SET "body" = NULL WHERE "type" = 'GRADE_POSTED' AND "body" IS NOT NULL;

CREATE TABLE "AccountChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AccountChange_targetId_createdAt_idx" ON "AccountChange"("targetId", "createdAt");
