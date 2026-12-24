-- Gradebook: versioned grading policies, grade items and score history.
-- Additive only. Existing Grade rows are neither changed nor copied.
-- See docs/gradebook.md.

-- CreateEnum
CREATE TYPE "ScoreEntryKind" AS ENUM ('SCORE', 'EXCUSE', 'UNEXCUSE');

-- CreateTable
CREATE TABLE "GradingPolicyVersion" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "rules" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GradingPolicyVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GradeItem" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "assignmentId" TEXT,
    "title" TEXT NOT NULL,
    "maxPoints" DECIMAL(65,30),
    "dueAt" TIMESTAMP(3),
    "categoryKey" TEXT,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "counts" BOOLEAN NOT NULL DEFAULT true,
    "extraCredit" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GradeItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScoreEntry" (
    "id" TEXT NOT NULL,
    "sequence" SERIAL NOT NULL,
    "gradeItemId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "kind" "ScoreEntryKind" NOT NULL,
    "points" DECIMAL(65,30),
    "maxPoints" DECIMAL(65,30),
    "returned" BOOLEAN NOT NULL DEFAULT false,
    "previousPoints" DECIMAL(65,30),
    "previousMaxPoints" DECIMAL(65,30),
    "reason" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoreEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GradingPolicyVersion_classId_version_key" ON "GradingPolicyVersion"("classId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "GradeItem_assignmentId_key" ON "GradeItem"("assignmentId");

-- CreateIndex
CREATE INDEX "GradeItem_classId_idx" ON "GradeItem"("classId");

-- CreateIndex
CREATE UNIQUE INDEX "ScoreEntry_sequence_key" ON "ScoreEntry"("sequence");

-- CreateIndex
CREATE INDEX "ScoreEntry_gradeItemId_studentId_sequence_idx" ON "ScoreEntry"("gradeItemId", "studentId", "sequence");

-- CreateIndex
CREATE INDEX "ScoreEntry_studentId_idx" ON "ScoreEntry"("studentId");

-- AddForeignKey
ALTER TABLE "GradingPolicyVersion" ADD CONSTRAINT "GradingPolicyVersion_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GradeItem" ADD CONSTRAINT "GradeItem_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GradeItem" ADD CONSTRAINT "GradeItem_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreEntry" ADD CONSTRAINT "ScoreEntry_gradeItemId_fkey" FOREIGN KEY ("gradeItemId") REFERENCES "GradeItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreEntry" ADD CONSTRAINT "ScoreEntry_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- History is append-only. Deletes stay possible so that removing a class or a
-- student account still cascades.
CREATE FUNCTION "reject_history_update"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

CREATE TRIGGER "GradingPolicyVersion_append_only" BEFORE UPDATE ON "GradingPolicyVersion"
  FOR EACH ROW EXECUTE FUNCTION "reject_history_update"();

CREATE TRIGGER "ScoreEntry_append_only" BEFORE UPDATE ON "ScoreEntry"
  FOR EACH ROW EXECUTE FUNCTION "reject_history_update"();
