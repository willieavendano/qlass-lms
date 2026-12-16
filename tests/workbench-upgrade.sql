-- CI only. Replay the two previous migrations with synthetic legacy records.
BEGIN;
CREATE SCHEMA rehearsal;
SET LOCAL search_path TO rehearsal;
\ir ../prisma/migrations/0_init/migration.sql
\ir ../prisma/migrations/20260707000000_pilot_features/migration.sql
INSERT INTO "User" ("id","email","updatedAt") VALUES ('u','u@example.invalid',now());
INSERT INTO "Class" ("id","name","joinCode","ownerId","updatedAt") VALUES ('c','Physics','code','u',now());
INSERT INTO "Post" ("id","classId","authorId","type","title","updatedAt") VALUES ('p','c','u','ASSIGNMENT','Lab',now()),('p2','c','u','ASSIGNMENT','Test',now());
INSERT INTO "Assignment" ("id","postId") VALUES ('a','p'), ('b','p2');
INSERT INTO "Submission" ("id","assignmentId","studentId","status","updatedAt") VALUES ('s','a','u','RETURNED',now()), ('t','b','u','GRADED',now());
INSERT INTO "Grade" ("id","submissionId","graderId","points","maxPoints","feedback","privateComment","returnedAt","updatedAt") VALUES ('g','s','u',3,4,'ok','restricted',now(),now()), ('h','t','u',4,4,'draft','restricted',now(),now());
INSERT INTO "Notification" ("id","userId","type","title","body") VALUES ('n','u','GRADE_POSTED','grade','old points');
INSERT INTO "AgentRun" ("id","classId","userId","input","drafts","status","updatedAt") VALUES ('r','c','u','{}','{}','REVIEW',now());

\ir ../prisma/migrations/20261216000000_workbench/migration.sql

DO $$
BEGIN
  IF (SELECT "returnedSnapshot" FROM "Grade" WHERE id = 'g')
      IS DISTINCT FROM '{"points":3,"maxPoints":4,"feedback":"ok"}'::jsonb
    OR (SELECT "returnedSnapshot" FROM "Grade" WHERE id = 'h') IS NOT NULL
    OR (SELECT body FROM "Notification" WHERE id = 'n') IS NOT NULL
    OR (SELECT count(*) FROM "UnitRevision" WHERE "runId" = 'r') <> 1
  THEN
    RAISE EXCEPTION 'Unexpected workbench migration result';
  END IF;
END $$;

ROLLBACK;
