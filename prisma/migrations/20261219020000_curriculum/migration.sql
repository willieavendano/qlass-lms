-- CreateTable
CREATE TABLE "CurriculumImport" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "curriculumKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "formatVersion" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CurriculumImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CurriculumPlacement" (
    "id" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "curriculumKey" TEXT NOT NULL,
    "unitKey" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "draftsHash" TEXT NOT NULL,
    "runVersion" TIMESTAMP(3) NOT NULL,
    "placedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CurriculumPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CurriculumImport_ownerId_createdAt_idx" ON "CurriculumImport"("ownerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CurriculumImport_ownerId_contentHash_key" ON "CurriculumImport"("ownerId", "contentHash");

-- CreateIndex
CREATE UNIQUE INDEX "CurriculumPlacement_runId_key" ON "CurriculumPlacement"("runId");

-- CreateIndex
CREATE INDEX "CurriculumPlacement_importId_idx" ON "CurriculumPlacement"("importId");

-- CreateIndex
CREATE UNIQUE INDEX "CurriculumPlacement_classId_curriculumKey_unitKey_key" ON "CurriculumPlacement"("classId", "curriculumKey", "unitKey");

-- AddForeignKey
ALTER TABLE "CurriculumPlacement" ADD CONSTRAINT "CurriculumPlacement_importId_fkey" FOREIGN KEY ("importId") REFERENCES "CurriculumImport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
