// Rehearse the production upgrade on a disposable loopback PostgreSQL server.
//
// Builds a separate database at the schema of an earlier release, loads
// synthetic data in that release's shape, applies the remaining migrations with
// the same Prisma commands a release uses, then checks that the data survived.
//
//   DATABASE_URL=postgresql://qlass:qlass@localhost:5432/qlass_test node tests/upgrade-rehearsal.mjs
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

// The last migration in the release production was running before PR #16.
const FROM = "20260707000000_pilot_features";
const DATABASE = "qlass_upgrade_rehearsal";

const url = new URL(process.env.DATABASE_URL ?? "");
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname), "Use a disposable loopback database");
assert.equal(url.pathname, "/qlass_test", "Use the disposable qlass_test server");
const target = new URL(url);
target.pathname = "/" + DATABASE;

function prisma(args, expected = 0) {
  const result = spawnSync("node_modules/.bin/prisma", args, {
    env: { ...process.env, DATABASE_URL: target.href, DIRECT_URL: target.href },
    encoding: "utf8",
  });
  const output = result.stdout + result.stderr;
  assert.equal(result.status, expected, `prisma ${args.slice(0, 2).join(" ")}\n${output}`);
  return output;
}

// Only columns that existed at FROM, as the previous app version would write them.
const legacyRows = (n) => [
  `INSERT INTO "User" ("id","email","updatedAt") VALUES ('t${n}','t${n}@example.invalid',now()),('s${n}','s${n}@example.invalid',now())`,
  `INSERT INTO "Class" ("id","name","joinCode","ownerId","updatedAt") VALUES ('c${n}','Physics','code${n}','t${n}',now())`,
  `INSERT INTO "ClassMembership" ("id","userId","classId","role") VALUES ('mt${n}','t${n}','c${n}','OWNER'),('ms${n}','s${n}','c${n}','STUDENT')`,
  `INSERT INTO "Post" ("id","classId","authorId","type","title","updatedAt") VALUES ('p${n}','c${n}','t${n}','ASSIGNMENT','Lab',now()),('q${n}','c${n}','t${n}','ASSIGNMENT','Test',now())`,
  `INSERT INTO "Assignment" ("id","postId") VALUES ('a${n}','p${n}'),('b${n}','q${n}')`,
  `INSERT INTO "Submission" ("id","assignmentId","studentId","status","updatedAt") VALUES ('returned${n}','a${n}','s${n}','RETURNED',now()),('graded${n}','b${n}','s${n}','GRADED',now())`,
  `INSERT INTO "Grade" ("id","submissionId","graderId","points","maxPoints","feedback","privateComment","returnedAt","updatedAt") VALUES ('g${n}','returned${n}','t${n}',3,4,'ok','restricted',now(),now()),('h${n}','graded${n}','t${n}',4,4,'draft','restricted',now(),now())`,
  `INSERT INTO "Notification" ("id","userId","type","title","body") VALUES ('n${n}','s${n}','GRADE_POSTED','grade','old points')`,
  `INSERT INTO "AgentRun" ("id","classId","userId","input","drafts","status","updatedAt") VALUES ('r${n}','c${n}','t${n}','{}','{}','REVIEW',now())`,
];

// Connect to the server through the existing database to create the disposable one.
const server = new PrismaClient({ datasources: { db: { url: url.href } } });
const dropRehearsal = () => server.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
const previous = await mkdtemp(join(tmpdir(), "qlass-previous-"));
let db;
try {
  await dropRehearsal();
  await server.$executeRawUnsafe(`CREATE DATABASE ${DATABASE}`);

  const migrations = (await readdir("prisma/migrations", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const remaining = migrations.slice(migrations.indexOf(FROM) + 1);
  assert.ok(migrations.includes(FROM) && remaining.length > 0, "Nothing to rehearse");

  await cp("prisma", previous, {
    recursive: true,
    filter: (source) => !remaining.some((name) => source.includes(name)),
  });
  prisma(["migrate", "deploy", "--schema", join(previous, "schema.prisma")]);

  db = new PrismaClient({ datasources: { db: { url: target.href } } });
  for (const statement of legacyRows(1)) await db.$executeRawUnsafe(statement);
  const tables = (await db.$queryRawUnsafe(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`
  )).map((row) => row.tablename);
  // Compare whole rows, ignoring columns the new release adds.
  const snapshot = async (columns) => {
    const result = {};
    for (const table of tables) {
      const names = columns?.[table] ?? (await db.$queryRawUnsafe(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY 1`, table
      )).map((row) => row.column_name);
      const rows = await db.$queryRawUnsafe(
        `SELECT ${names.map((name) => `"${name}"::text`).join(",")} FROM "${table}" ORDER BY 1, 2`);
      result[table] = { names, rows };
    }
    return result;
  };
  const before = await snapshot();
  const columns = Object.fromEntries(Object.entries(before).map(([table, { names }]) => [table, names]));

  // The hosted build runs this check, so an unmigrated database must stop a release.
  assert.match(prisma(["migrate", "status"], 1), /have not yet been applied/);
  prisma(["migrate", "deploy"]);
  prisma(["migrate", "status"]);
  assert.match(prisma(["migrate", "deploy"]), /No pending migrations/);
  prisma(["migrate", "diff", "--from-url", target.href, "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code"]);

  // The one intended change to existing values: old notifications could carry a score.
  const expected = structuredClone(before);
  for (const row of expected.Notification.rows) row.body = null;
  assert.deepEqual(await snapshot(columns), expected);

  const grade = (id) => db.grade.findUniqueOrThrow({ where: { id } });
  assert.deepEqual((await grade("g1")).returnedSnapshot, { points: 3, maxPoints: 4, feedback: "ok" });
  assert.equal((await grade("h1")).returnedSnapshot, null, "An ambiguous private grade must stay unreleased");
  assert.equal(await db.unitRevision.count({ where: { runId: "r1" } }), 1);
  assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: "r1" } })).reviewCompleted, false);

  // After an app-only rollback the previous version keeps writing to this schema.
  for (const statement of legacyRows(2)) await db.$executeRawUnsafe(statement);
  assert.equal(await db.user.count(), 4);

  console.log(`Upgrade rehearsal passed: ${FROM} -> ${remaining.join(", ")} (${tables.length} existing tables compared)`);
} finally {
  await db?.$disconnect();
  await dropRehearsal();
  await server.$disconnect();
  await rm(previous, { recursive: true, force: true });
}
