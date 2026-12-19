-- School records: Person, student/staff records, dated status history, audit.
-- Additive only; no existing table is changed. See docs/records.md.

-- CreateEnum
CREATE TYPE "StudentRecordStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED');

-- CreateEnum
CREATE TYPE "StaffRecordStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'INACTIVE', 'SEPARATED');

-- CreateTable
CREATE TABLE "Person" (
    "id" TEXT NOT NULL,
    "givenName" TEXT NOT NULL,
    "familyName" TEXT NOT NULL,
    "preferredName" TEXT,
    "dateOfBirth" DATE,
    "email" TEXT,
    "phone" TEXT,
    "notes" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentRecord" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "studentNumber" TEXT NOT NULL,
    "gradeLevel" TEXT,
    "enrolledOn" DATE NOT NULL,
    "status" "StudentRecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "statusEffectiveOn" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffRecord" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "employeeNumber" TEXT NOT NULL,
    "jobTitle" TEXT,
    "department" TEXT,
    "hiredOn" DATE NOT NULL,
    "status" "StaffRecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "statusEffectiveOn" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordStatusChange" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "recordKind" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "effectiveOn" DATE NOT NULL,
    "reason" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecordStatusChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordAuditEvent" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecordAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Person_userId_key" ON "Person"("userId");

-- CreateIndex
CREATE INDEX "Person_familyName_givenName_idx" ON "Person"("familyName", "givenName");

-- CreateIndex
CREATE UNIQUE INDEX "StudentRecord_personId_key" ON "StudentRecord"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentRecord_studentNumber_key" ON "StudentRecord"("studentNumber");

-- CreateIndex
CREATE INDEX "StudentRecord_status_idx" ON "StudentRecord"("status");

-- CreateIndex
CREATE UNIQUE INDEX "StaffRecord_personId_key" ON "StaffRecord"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "StaffRecord_employeeNumber_key" ON "StaffRecord"("employeeNumber");

-- CreateIndex
CREATE INDEX "StaffRecord_status_idx" ON "StaffRecord"("status");

-- CreateIndex
CREATE INDEX "RecordStatusChange_personId_createdAt_idx" ON "RecordStatusChange"("personId", "createdAt");

-- CreateIndex
CREATE INDEX "RecordStatusChange_recordId_effectiveOn_idx" ON "RecordStatusChange"("recordId", "effectiveOn");

-- CreateIndex
CREATE INDEX "RecordAuditEvent_personId_createdAt_idx" ON "RecordAuditEvent"("personId", "createdAt");

-- AddForeignKey
ALTER TABLE "StudentRecord" ADD CONSTRAINT "StudentRecord_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffRecord" ADD CONSTRAINT "StaffRecord_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
