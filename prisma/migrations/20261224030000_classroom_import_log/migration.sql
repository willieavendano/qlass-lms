-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "importKey" TEXT;

-- CreateTable
CREATE TABLE "ClassroomImportRun" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "retryOfId" TEXT,
    "heartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ClassroomImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassroomImportCourse" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "googleCourseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "classId" TEXT,
    "itemsOnly" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "counts" JSONB,
    "reason" TEXT,
    "previewToken" TEXT,
    "retriedInRunId" TEXT,
    "activeKey" TEXT,

    CONSTRAINT "ClassroomImportCourse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassroomImportItem" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "parentId" TEXT NOT NULL DEFAULT '',
    "googleId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,

    CONSTRAINT "ClassroomImportItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClassroomImportRun_ownerId_createdAt_idx" ON "ClassroomImportRun"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "ClassroomImportRun_status_heartbeatAt_idx" ON "ClassroomImportRun"("status", "heartbeatAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClassroomImportCourse_activeKey_key" ON "ClassroomImportCourse"("activeKey");

-- CreateIndex
CREATE INDEX "ClassroomImportCourse_classId_idx" ON "ClassroomImportCourse"("classId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassroomImportCourse_runId_googleCourseId_key" ON "ClassroomImportCourse"("runId", "googleCourseId");

-- CreateIndex
CREATE UNIQUE INDEX "ClassroomImportItem_courseId_kind_parentId_googleId_key" ON "ClassroomImportItem"("courseId", "kind", "parentId", "googleId");

-- CreateIndex
CREATE UNIQUE INDEX "Attachment_importKey_key" ON "Attachment"("importKey");

-- AddForeignKey
ALTER TABLE "ClassroomImportRun" ADD CONSTRAINT "ClassroomImportRun_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomImportCourse" ADD CONSTRAINT "ClassroomImportCourse_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ClassroomImportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomImportCourse" ADD CONSTRAINT "ClassroomImportCourse_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassroomImportItem" ADD CONSTRAINT "ClassroomImportItem_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "ClassroomImportCourse"("id") ON DELETE CASCADE ON UPDATE CASCADE;

