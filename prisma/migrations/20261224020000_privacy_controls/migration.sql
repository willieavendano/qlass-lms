-- Instance privacy contact, alpha indicator and an audit of personal-data
-- exports. Additive only: existing rows keep working and start in alpha mode.

ALTER TABLE "SystemSettings"
    ADD COLUMN "alphaMode" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "privacyContactName" TEXT,
    ADD COLUMN "privacyContactEmail" TEXT;

CREATE TABLE "DataExport" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DataExport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DataExport_createdAt_idx" ON "DataExport"("createdAt");
CREATE INDEX "DataExport_subjectId_createdAt_idx" ON "DataExport"("subjectId", "createdAt");
