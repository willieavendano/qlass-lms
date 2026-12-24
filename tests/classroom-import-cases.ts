// Awkward courses and people, one independent case each. All cases run before
// the result is reported, so one failure cannot hide another.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { previewImport, retryImport, startImport } from "@/lib/classroom-import";
import { DEFAULT_OPTIONS } from "@/lib/classroom-import-types";
import { prisma as db } from "@/lib/db";
import { cleanUp, course, email, runImport, scripted, tag } from "./classroom-import-fixtures";

const newTeacher = () =>
  db.user.create({ data: { email: email("t" + randomUUID().slice(0, 8)), systemRole: "TEACHER" } }).then((u) => u.id);

/** A course whose only student is new, so cases cannot affect each other. */
function lone(name: string) {
  const c = course(name);
  const g = `${tag}-${name}-g`;
  c.people = [{ googleUserId: g, email: email(name), name: "Sam Pupil", image: null, role: "STUDENT" }];
  c.work = [c.work[0]];
  c.work[0].submissions[0].googleUserId = g;
  return { c, g, sub: c.work[0].submissions[0] };
}
const findSubmission = (id: string) =>
  db.submission.findUnique({ where: { googleSubmissionId: id }, include: { grade: true, attachments: true } });
const googleLink = (providerAccountId: string) => ({ create: { type: "oauth", provider: "google", providerAccountId } });

const cases: Record<string, () => Promise<void>> = {
  async "2: an emoji on a cut never breaks a course"() {
    const me = await newTeacher();
    const c = course("emoji");
    const [first] = c.announcements;
    c.announcements = [0, 1, 2, 3].map((n) => ({
      ...first, id: `${first.id}-${n}`, text: n === 1 ? "a".repeat(79) + "🎉 party" : `Note ${n}`,
    }));
    c.work[0].title = "b".repeat(98) + "🎉 a long title";
    c.work[1].title = "nul \u0000 and half \ud83c";
    c.work[1].files[0].name = "c".repeat(199) + "🎉.txt";
    const { source } = scripted([c]);
    const log = await runImport(me, source, [c.id]);
    assert.equal(log.status, "DONE", JSON.stringify(log.courses[0].reason));
    assert.equal(log.courses[0].counts!.announcements.created, 4);
    assert.equal(log.courses[0].counts!.attachments.created, 4);
  },

  async "2: a log that cannot be written does not end the course"() {
    const me = await newTeacher();
    const { c } = lone("logless");
    const { source, failing } = scripted([c]);
    failing.add(c.work[0].files[0].id);
    const suffix = tag.replace(/-/g, "");
    // Only this course's items are refused, by the database itself.
    await db.$executeRawUnsafe(`CREATE FUNCTION refuse_${suffix}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW."googleId" LIKE '${c.id}%' THEN RAISE EXCEPTION 'refused'; END IF; RETURN NEW; END $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER refuse_${suffix} BEFORE INSERT ON "ClassroomImportItem"
      FOR EACH ROW EXECUTE FUNCTION refuse_${suffix}()`);
    let log;
    try {
      log = await runImport(me, source, [c.id]);
    } finally {
      await db.$executeRawUnsafe(`DROP FUNCTION refuse_${suffix}() CASCADE`);
    }
    assert.equal(log.courses[0].counts!.announcements.created, 1);
    assert.ok(await findSubmission(c.work[0].submissions[0].id));
    // The failed file has no row to retry, so the whole course must be.
    assert.equal(log.courses[0].status, "FAILED");
    failing.clear();
    assert.equal((await retryImport(me, log.id, source)).status, "DONE");
    assert.equal(await db.attachment.count({ where: { driveFileId: { startsWith: c.id } } }), 2);
  },

  async "3: released work a student acted on is left alone"() {
    const me = await newTeacher();
    const actions: [string, boolean, Prisma.SubmissionUpdateInput][] = [
      ["unsubmitted", true, { status: "ASSIGNED", turnedInAt: null }],
      ["resubmitted", true, { status: "TURNED_IN", turnedInAt: new Date("2027-01-09T10:00:00Z") }],
      ["newfile", false, { status: "TURNED_IN", turnedInAt: new Date("2027-01-09T10:00:00Z") }],
    ];
    for (const [name, turnedIn, action] of actions) {
      const { c, sub } = lone(name);
      Object.assign(sub, { grade: null, turnedIn, turnedInAt: turnedIn ? sub.turnedInAt : null });
      const { source } = scripted([c]);
      await runImport(me, source, [c.id]);
      await db.post.update({ where: { googleCourseWorkId: c.work[0].id }, data: { status: "PUBLISHED" } });
      const { id } = (await findSubmission(sub.id))!;
      await db.submission.update({ where: { id }, data: action });
      const before = await findSubmission(sub.id);
      // Classroom moves on too: a grade and another file.
      sub.grade = 7;
      sub.files.push({ id: `${c.id}-extra`, name: "extra.txt" });
      const log = await runImport(me, source, [c.id]);
      assert.equal(log.status, "DONE");
      assert.deepEqual(await findSubmission(sub.id), before, name);
    }
  },

  async "4: an unverified account is never enrolled by its email address"() {
    const me = await newTeacher();
    for (const role of ["TEACHER", "STUDENT"] as const) {
      const { c, g, sub } = lone("squat" + role.toLowerCase());
      c.people[0].role = role;
      const squatter = await db.user.create({ data: { email: c.people[0].email!, passwordHash: "x" } });
      const { source } = scripted([c]);
      const [preview] = await previewImport(me, [c.id], DEFAULT_OPTIONS, source);
      assert.match(preview.warnings.join(), /Sam Pupil/);
      const log = await runImport(me, source, [c.id]);
      const classId = log.courses[0].classId!;
      assert.equal(log.courses[0].status, "PARTIAL");
      const [item] = log.courses[0].items.filter((i) => i.kind === "PERSON");
      assert.match(item.reason!, /sign in to Qlass with Google/);
      assert.equal(await db.classMembership.count({ where: { classId, userId: squatter.id } }), 0);
      assert.equal((await db.user.findUniqueOrThrow({ where: { id: squatter.id } })).googleUserId, null);
      assert.equal(await findSubmission(sub.id), null);
      // Signing in with Google proves it. The retry then brings their work too.
      await db.user.update({ where: { id: squatter.id }, data: { accounts: googleLink(g) } });
      const retried = await retryImport(me, log.id, source);
      assert.equal(retried.status, "DONE");
      assert.equal(await db.classMembership.count({ where: { classId, userId: squatter.id, role } }), 1);
      if (role === "STUDENT") {
        const work = await findSubmission(sub.id);
        assert.deepEqual([work!.studentId, work!.attachments.length], [squatter.id, 1]);
      }
    }
  },

  async "4: a Google id stamped by the old importer is not proof either"() {
    const me = await newTeacher();
    const { c, g, sub } = lone("stamped");
    const squatter = await db.user.create({ data: { email: c.people[0].email!, passwordHash: "x", googleUserId: g } });
    const { source } = scripted([c]);
    const log = await runImport(me, source, [c.id]);
    assert.equal(await db.classMembership.count({ where: { classId: log.courses[0].classId!, userId: squatter.id } }), 0);
    // The real person, signed in under another address, is the one who matches.
    const owner = await db.user.create({ data: { email: email("real"), accounts: googleLink(g) } });
    await retryImport(me, log.id, source);
    assert.equal((await findSubmission(sub.id))!.studentId, owner.id);
  },

  async "4: a member who joined with a password gets no Classroom work"() {
    const me = await newTeacher();
    const { c, sub } = lone("joined");
    const { source } = scripted([c]);
    c.people = [];
    const first = await runImport(me, source, [c.id]);
    const { c: full } = lone("joined");
    const joined = await db.user.create({ data: { email: full.people[0].email!, passwordHash: "x" } });
    await db.classMembership.create({ data: { classId: first.courses[0].classId!, userId: joined.id, role: "STUDENT" } });
    const log = await runImport(me, scripted([full]).source, [c.id]);
    assert.equal(log.courses[0].status, "PARTIAL");
    assert.equal(await findSubmission(sub.id), null);
  },

  async "4: the preview names new co-teachers"() {
    const me = await newTeacher();
    const { c } = lone("named");
    c.people[0].role = "TEACHER";
    const [preview] = await previewImport(me, [c.id], DEFAULT_OPTIONS, scripted([c]).source);
    assert.deepEqual(preview.newTeachers, [`Sam Pupil (${c.people[0].email})`]);
  },

  async "5: storage keys are plain ASCII and the real name is kept"() {
    const me = await newTeacher();
    const { c } = lone("accents");
    const name = "Résumé [final] – #1.pdf";
    c.work[0].files[0].name = name;
    await runImport(me, scripted([c]).source, [c.id]);
    const file = await db.attachment.findFirstOrThrow({ where: { driveFileId: c.work[0].files[0].id } });
    assert.equal(file.fileName, name);
    assert.match(file.storageKey, /^uploads\/[0-9a-f-]{36}\/file\.pdf$/);
  },

  async "courses that share new students import together"() {
    const me = await newTeacher();
    const { c: one } = lone("shared");
    const { c: two } = lone("sharing");
    two.people = one.people;
    two.work[0].submissions[0].googleUserId = one.people[0].googleUserId!;
    const log = await runImport(me, scripted([one, two]).source, [one.id, two.id]);
    assert.deepEqual(log.courses.map((c) => c.status), ["DONE", "DONE"]);
  },

  async "7: a retry imports only what was previewed"() {
    const me = await newTeacher();
    const { c } = lone("drift");
    const { source, failing } = scripted([c]);
    const [preview] = await previewImport(me, [c.id], DEFAULT_OPTIONS, source);
    failing.add(c.id);
    const log = await startImport(me, [{ courseId: c.id, name: "Drift", token: preview.token! }], DEFAULT_OPTIONS, source);
    assert.equal(log.status, "FAILED");
    // Still unreadable: the token has to survive a second retry.
    const second = await retryImport(me, log.id, source);
    failing.clear();
    c.people.push({ googleUserId: `${tag}-late`, email: email("late"), name: "Late", image: null, role: "TEACHER" });
    const third = await retryImport(me, second.id, source);
    assert.equal(third.courses[0].status, "STALE");
    assert.equal(await db.class.count({ where: { googleCourseId: c.id } }), 0);
  },

  async "8: an email held by a different Google account fails with its own reason"() {
    const me = await newTeacher();
    const { c, sub } = lone("mismatch");
    await db.user.create({ data: { email: c.people[0].email!, accounts: googleLink(`${tag}-someone`) } });
    const log = await runImport(me, scripted([c]).source, [c.id]);
    const failed = log.courses[0].items.filter((i) => i.outcome === "FAILED");
    assert.deepEqual(failed.map((i) => i.kind), ["PERSON"]);
    assert.match(failed[0].reason!, /different Google account/);
    assert.equal(await findSubmission(sub.id), null);
  },
};

async function main() {
  let failures = 0;
  for (const [name, run] of Object.entries(cases)) {
    try {
      await run();
    } catch (error) {
      failures += 1;
      console.error(`FAILED ${name}\n  ${error instanceof Error ? error.message.slice(0, 300) : error}`);
    }
  }
  if (failures) process.exitCode = 1;
}

main().finally(cleanUp);
