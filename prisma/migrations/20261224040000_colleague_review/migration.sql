-- CreateEnum
CREATE TYPE "ColleagueReviewState" AS ENUM ('REQUESTED', 'CHANGES_REQUESTED', 'APPROVED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "ColleagueReview" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "state" "ColleagueReviewState" NOT NULL DEFAULT 'REQUESTED',
    "context" JSONB NOT NULL,
    "openKey" TEXT,
    "decidedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ColleagueReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ColleagueReviewEvent" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "body" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ColleagueReviewEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ColleagueReview_openKey_key" ON "ColleagueReview"("openKey");

-- CreateIndex
CREATE INDEX "ColleagueReview_revisionId_idx" ON "ColleagueReview"("revisionId");

-- CreateIndex
CREATE INDEX "ColleagueReview_reviewerId_closedAt_idx" ON "ColleagueReview"("reviewerId", "closedAt");

-- CreateIndex
CREATE INDEX "ColleagueReviewEvent_reviewId_createdAt_idx" ON "ColleagueReviewEvent"("reviewId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ColleagueReviewEvent_reviewId_key_key" ON "ColleagueReviewEvent"("reviewId", "key");

-- AddForeignKey
ALTER TABLE "ColleagueReview" ADD CONSTRAINT "ColleagueReview_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "UnitRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ColleagueReviewEvent" ADD CONSTRAINT "ColleagueReviewEvent_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "ColleagueReview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

