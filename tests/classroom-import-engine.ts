// Runs the importer against the disposable database with a scripted course in
// place of Google, so failures, retries and races use real constraints.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  getImportLog,
  listImportLogs,
  previewImport,
  retryImport,
  settleInterruptedRuns,
  startImport,
} from "@/lib/classroom-import";
import { DEFAULT_OPTIONS, type ImportLog } from "@/lib/classroom-import-types";
import type { ClassroomSource, CourseSnapshot } from "@/lib/classroom-source";
import { prisma as db } from "@/lib/db";

assert.equal(process.env.QLASS_TEST_DATABASE, "1", "Use a disposable integration database");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));

const tag = randomUUID();
const SECRET = "ya29.secret-token";
const email = (name: string) => `${name}-${tag}@example.invalid`;
const googleError = (status: number) =>
  Object.assign(new Error(`Bearer ${SECRET}`), { response: { status }, config: { headers: { Authorization: SECRET } } });

function course(name = "main"): CourseSnapshot {
  const id = `${tag}-${name}`;
  const link = { linkUrl: null, youtubeUrl: null, createdAt: null, extraLinks: 0 };
  const work = (n: number) => ({
    ...link, id: `${id}-w${n}`, title: `Lab ${n}`, description: "Measure.", topicId: `${id}-t`, points: 10,
    dueDate: "2027-01-05T14:00:00.000Z", files: [{ id: `${id}-f${n}`, name: `../../sheet ${n}.txt` }],
    submissions: [{
      id: `${id}-s${n}`, googleUserId: `${tag}-g1`, turnedIn: true, turnedInAt: "2027-01-04T10:00:00.000Z", grade: 9,
      files: [{ id: `${id}-sf${n}`, name: "Student Name essay.txt" }],
    }],
    submissionsError: null as string | null,
  });
  return {
    id, name: `Course ${name}`, section: null, description: null, selfGoogleId: null,
    topics: [{ id: `${id}-t`, name: "Motion" }],
    people: [
      { googleUserId: `${tag}-g1`, email: email("student"), name: "New Name", image: null, role: "STUDENT" },
      { googleUserId: `${tag}-g2`, email: email("colleague"), name: "New Name", image: null, role: "STUDENT" },
    ],
    work: [work(1), work(2)],
    announcements: [{ ...link, id: `${id}-a1`, text: "Welcome", files: [] }],
  };
}

/** A source whose failures the test switches on and off. */
function scripted(snapshots: CourseSnapshot[]) {
  const failing = new Set<string>();
  const downloads: string[] = [];
  let gate: Promise<void> | null = null;
  const source: ClassroomSource = {
    async snapshot(courseId) {
      if (failing.has(courseId)) throw googleError(503);
      return structuredClone(snapshots.find((s) => s.id === courseId)!);
    },
    async download(file) {
      await gate;
      downloads.push(file.id);
      if (failing.has(file.id)) throw googleError(403);
      return { fileName: file.name, mimeType: "text/plain", buffer: Buffer.from("x") };
    },
  };
  return { source, failing, downloads, hold: (wait: Promise<void> | null) => { gate = wait; } };
}

async function runImport(userId: string, source: ClassroomSource, ids: string[]) {
  const previews = await previewImport(userId, ids, DEFAULT_OPTIONS, source);
  const courses = previews.map((p) => ({ courseId: p.courseId, name: p.name || "Course", token: p.token ?? "0".repeat(64) }));
  return startImport(userId, courses, DEFAULT_OPTIONS, source);
}

const footprint = async () => ({
  users: await db.user.count({ where: { email: { contains: tag } } }),
  classes: await db.class.count({ where: { googleCourseId: { startsWith: tag } } }),
  memberships: await db.classMembership.count({ where: { class: { googleCourseId: { startsWith: tag } } } }),
  posts: await db.post.count({ where: { class: { googleCourseId: { startsWith: tag } } } }),
  submissions: await db.submission.count({ where: { googleSubmissionId: { startsWith: tag } } }),
  grades: await db.grade.count({ where: { submission: { googleSubmissionId: { startsWith: tag } } } }),
  files: await db.attachment.count({ where: { driveFileId: { startsWith: tag } } }),
});
const outcomes = (log: ImportLog, outcome: string) =>
  log.courses.flatMap((c) => c.items.filter((i) => i.outcome === outcome));

async function main() {
  const teacher = await db.user.create({ data: { email: email("teacher"), systemRole: "TEACHER" } });
  const rival = await db.user.create({ data: { email: email("rival"), systemRole: "TEACHER" } });
  const colleague = await db.user.create({ data: { email: email("colleague"), name: "Kept", systemRole: "TEACHER" } });
  const me = teacher.id;
  const main = course();
  const [w1, w2] = main.work;
  const { source, failing, downloads, hold } = scripted([main, course("two"), course("race"), course("busy")]);

  // Dry run: counts, and nothing written.
  const before = await footprint();
  const [preview] = await previewImport(me, [main.id], DEFAULT_OPTIONS, source);
  assert.equal(preview.action, "create");
  assert.equal(preview.counts.assignments.created, 2);
  assert.equal(preview.counts.attachments.created, 4);
  assert.deepEqual(await footprint(), before);
  assert.equal(await db.classroomImportRun.count({ where: { ownerId: me } }), 0);
  assert.equal(downloads.length, 0);

  // Partial failure: one file and one whole course fail, the rest land.
  const [f1, sf2] = [w1.files[0].id, w2.submissions[0].files[0].id];
  const two = `${tag}-two`;
  failing.add(f1).add(sf2);
  const previews = await previewImport(me, [main.id, two], DEFAULT_OPTIONS, source);
  failing.add(two);
  const first = await startImport(
    me, previews.map((p) => ({ courseId: p.courseId, name: p.name, token: p.token! })), DEFAULT_OPTIONS, source
  );
  assert.deepEqual(first.courses.map((c) => c.status), ["PARTIAL", "FAILED"]);
  assert.equal(first.status, "PARTIAL");
  assert.equal(first.canRetry, true);
  assert.equal(first.courses[0].counts!.attachments.failed, 2);
  assert.equal(first.courses[0].counts!.attachments.created, 2);
  assert.match(first.courses[1].reason!, /could not be reached/);
  assert.deepEqual(outcomes(first, "FAILED").map((i) => i.kind), ["ATTACHMENT", "ATTACHMENT"]);
  assert.equal(outcomes(first, "CREATED").length, 2);

  // The saved log holds no token, address, or student or student-file name.
  const saved = JSON.stringify(await db.classroomImportRun.findMany({
    where: { ownerId: me }, include: { courses: { include: { items: true } } },
  }));
  for (const secret of [SECRET, "@", "New Name", "Student Name"]) assert.ok(!saved.includes(secret), secret);

  // Nothing released, nobody notified, no grade returned.
  const classId = first.courses[0].classId!;
  assert.equal(await db.post.count({ where: { classId, status: { not: "DRAFT" } } }), 0);
  assert.equal(await db.grade.count({ where: { submission: { googleSubmissionId: { startsWith: tag } }, returnedAt: { not: null } } }), 0);
  assert.equal(await db.submission.count({ where: { googleSubmissionId: { startsWith: tag }, status: "RETURNED" } }), 0);
  assert.equal(await db.notification.count({ where: { user: { email: { contains: tag } } } }), 0);
  // An existing account keeps its name and system role.
  const kept = await db.user.findUniqueOrThrow({ where: { id: colleague.id } });
  assert.deepEqual([kept.name, kept.systemRole], ["Kept", "TEACHER"]);
  // Drive names cannot steer the storage path.
  const stored = await db.attachment.findMany({ where: { driveFileId: { startsWith: tag } } });
  assert.ok(stored.every((a) => a.storageKey.split("/").length === 3 && !a.storageKey.includes("..")));

  // Only the owner sees or retries it.
  await assert.rejects(getImportLog(rival.id, first.id), { status: 404 });
  await assert.rejects(retryImport(rival.id, first.id, source), { status: 404 });
  assert.equal((await listImportLogs(rival.id)).length, 0);

  // Retry touches only what failed, and a double click cannot run it twice.
  failing.clear();
  downloads.length = 0;
  main.work.push({ ...w1, id: `${main.id}-w3`, title: "Added later", files: [], submissions: [] });
  const attempts = await Promise.allSettled([retryImport(me, first.id, source), retryImport(me, first.id, source)]);
  const [retried] = attempts.flatMap((a) => (a.status === "fulfilled" ? a.value : []));
  assert.equal(attempts.filter((a) => a.status === "rejected").length, 1);
  assert.equal(retried.retryOfId, first.id);
  assert.equal(retried.status, "DONE");
  assert.deepEqual(downloads.filter((id) => id.startsWith(main.id + "-")).sort(), [f1, sf2].sort());
  assert.equal(await db.post.count({ where: { googleCourseWorkId: `${main.id}-w3` } }), 0);
  assert.equal(retried.courses[1].counts!.assignments.created, 2);
  const settled = await getImportLog(me, first.id);
  assert.equal(settled.canRetry, false);
  assert.ok(settled.courses.every((c) => c.retried));
  await assert.rejects(retryImport(me, first.id, source), { status: 409 });
  main.work.pop();

  // Importing everything again writes nothing new.
  const complete = await footprint();
  assert.equal(complete.files, 8);
  downloads.length = 0;
  const again = await runImport(me, source, [main.id, two]);
  assert.equal(again.status, "DONE");
  assert.deepEqual(await footprint(), complete);
  assert.equal(downloads.length, 0);
  for (const { counts } of again.courses) {
    for (const tally of Object.values(counts!)) assert.equal(tally.created + tally.updated + tally.failed, 0);
  }

  // A re-run keeps class roles, released posts and grades as they are.
  await db.classMembership.update({
    where: { classId_userId: { classId, userId: colleague.id } }, data: { role: "TEACHER" },
  });
  const post = await db.post.update({ where: { googleCourseWorkId: w1.id }, data: { status: "PUBLISHED" } });
  const grade = await db.grade.findFirstOrThrow({ where: { submission: { googleSubmissionId: w1.submissions[0].id } } });
  await db.grade.update({ where: { id: grade.id }, data: { points: 4 } });
  w1.title = w2.title = "Renamed in Classroom";
  w1.files.push({ id: `${main.id}-late`, name: "late.txt" });
  w1.submissions[0].grade = 1;
  const rerun = await runImport(me, source, [main.id]);
  assert.equal(rerun.courses[0].counts!.assignments.updated, 1);
  const released = await db.post.findUniqueOrThrow({ where: { id: post.id }, include: { attachments: true } });
  assert.deepEqual([released.title, released.status, released.attachments.length], ["Lab 1", "PUBLISHED", 1]);
  assert.equal((await db.post.findUniqueOrThrow({ where: { googleCourseWorkId: w2.id } })).status, "DRAFT");
  assert.equal((await db.grade.findUniqueOrThrow({ where: { id: grade.id } })).points, 4);
  const membership = { where: { classId_userId: { classId, userId: colleague.id } } };
  assert.equal((await db.classMembership.findUniqueOrThrow(membership)).role, "TEACHER");

  // Another teacher of the same course cannot take over the class.
  const [blocked] = await previewImport(rival.id, [main.id], DEFAULT_OPTIONS, source);
  assert.deepEqual([blocked.action, blocked.classId, blocked.token], ["blocked", null, null]);
  const refused = await runImport(rival.id, source, [main.id]);
  assert.equal(refused.courses[0].status, "BLOCKED");
  assert.equal(refused.canRetry, false);
  assert.equal(await db.classMembership.count({ where: { classId, userId: rival.id } }), 0);

  // A course that changed after its preview is not written.
  const [stale] = await previewImport(me, [main.id], DEFAULT_OPTIONS, source);
  w2.title = "Changed again";
  const missed = await startImport(me, [{ courseId: main.id, name: "x", token: stale.token! }], DEFAULT_OPTIONS, source);
  assert.equal(missed.courses[0].status, "STALE");
  assert.equal((await db.post.findUniqueOrThrow({ where: { googleCourseWorkId: w2.id } })).title, "Renamed in Classroom");

  // Two confirms of the same preview: one class, one of everything.
  const race = `${tag}-race`;
  const [racing] = await previewImport(me, [race], DEFAULT_OPTIONS, source);
  const confirm = () => startImport(me, [{ courseId: race, name: "Race", token: racing.token! }], DEFAULT_OPTIONS, source);
  const raced = await Promise.all([confirm(), confirm()]);
  assert.deepEqual(raced.map((r) => r.courses[0].status).sort(), ["DONE", "STALE"]);
  assert.equal(await db.class.count({ where: { googleCourseId: race } }), 1);
  assert.equal(await db.attachment.count({ where: { driveFileId: { startsWith: race } } }), 4);

  // A stopped process: its course stays locked until it is settled, then retries.
  const busy = `${tag}-busy`;
  let open = () => {};
  hold(new Promise<void>((resolve) => { open = resolve; }));
  const stuck = runImport(me, source, [busy]);
  while (!(await db.attachment.count({ where: { driveFileId: { startsWith: race } } }))
    || !(await db.classroomImportCourse.count({ where: { googleCourseId: busy, classId: { not: null } } }))) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const blockedByLock = await runImport(me, source, [busy]);
  assert.match(blockedByLock.courses[0].reason!, /still running/);
  await settleInterruptedRuns(Date.now() + 60 * 60_000);
  const interrupted = (await listImportLogs(me)).find((r) => r.canRetry)!;
  assert.equal(interrupted.courses[0].status, "FAILED");
  // The old process wakes up while the retry runs. Neither duplicates a file.
  const resumed = retryImport(me, interrupted.id, source);
  open();
  hold(null);
  let finished = await resumed;
  await stuck;
  // They may collide within one heartbeat; what lost is reported and retryable.
  if (finished.canRetry) finished = await retryImport(me, finished.id, source);
  assert.equal(finished.status, "DONE");
  assert.equal(await db.attachment.count({ where: { driveFileId: { startsWith: busy } } }), 4);
  assert.equal((await getImportLog(me, interrupted.id)).status, "FAILED");

  // Removing the account removes its logs.
  await db.class.deleteMany({ where: { googleCourseId: { startsWith: tag } } });
  await db.user.delete({ where: { id: me } });
  assert.equal(await db.classroomImportRun.count({ where: { ownerId: me } }), 0);
}

main()
  .finally(async () => {
    await db.class.deleteMany({ where: { googleCourseId: { startsWith: tag } } });
    await db.user.deleteMany({ where: { email: { contains: tag } } });
    await db.$disconnect();
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
