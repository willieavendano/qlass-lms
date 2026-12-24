import { chromium } from "playwright";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const BIO = "demo-course-bio";
const ALGEBRA = "demo-course-algebra";

export async function checkClassroomImport({ db, actor, admin, learn, guardian, origin, uploadDir, url }) {
  // Failures, retries and races, with a scripted course instead of Google.
  for (const script of ["classroom-import-engine", "classroom-import-cases"]) {
    await promisify(execFile)("npx", ["tsx", `tests/${script}.ts`], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, QLASS_TEST_DATABASE: "1",
        DATABASE_URL: url.href, DIRECT_URL: url.href, STORAGE_PROVIDER: "local", UPLOAD_DIR: uploadDir },
      timeout: 60000,
    });
  }

  // The routes and page, with the built-in demo courses.
  const teacher = await actor("TEACHER");
  const other = await actor("TEACHER");
  const teach = teacher.request;
  const api = "/import/classroom";
  const objects = join(uploadDir, "uploads");
  try {
    for (const outsider of [learn, guardian.request]) {
      await outsider(api, "GET", undefined, 403);
      await outsider(api + "/preview", "POST", { courseIds: [BIO] }, 403);
      await outsider(api + "/import", "POST", {}, 403);
      await outsider(api + "/runs", "GET", undefined, 403);
    }
    const preview = async (courseId) => (await teach(api + "/preview", "POST", { courseIds: [courseId] })).courses[0];
    const plan = await preview(BIO);
    assert.equal(plan.counts.assignments.created, 3);
    assert.equal(await db.class.count({ where: { googleCourseId: BIO } }), 0);
    assert.equal(await db.classroomImportRun.count({ where: { ownerId: teacher.userId } }), 0);

    // Storage refuses the one file; everything else still arrives, hidden.
    await chmod(objects, 0o500);
    const confirm = { courses: [{ courseId: BIO, name: plan.name, token: plan.token }] };
    const { run } = await teach(api + "/import", "POST", confirm).finally(() => chmod(objects, 0o700));
    assert.equal(run.status, "PARTIAL");
    assert.equal(run.courses[0].counts.assignments.created, 3);
    assert.match(run.courses[0].items[0].reason, /could not store/);
    const { classId } = run.courses[0];
    const pupil = await db.user.findUniqueOrThrow({ where: { googleUserId: "demo-user-ada.lovelace@demo.qlass" } });
    assert.equal(await db.notification.count({ where: { userId: pupil.id } }), 0);
    assert.equal(await db.post.count({ where: { classId, status: "PUBLISHED" } }), 0);

    // An enrolled student sees no trace of it, topic names included.
    const reader = await actor("STUDENT");
    await db.classMembership.create({ data: { classId, userId: reader.userId, role: "STUDENT" } });
    const base = "/classes/" + classId;
    assert.deepEqual(await reader.request(base + "/classwork"), { posts: [], categories: [] });
    assert.deepEqual((await reader.request(base)).class.categories, []);
    assert.equal((await reader.request(base + "/stream")).posts.length, 0);
    await reader.request(base + "/stream?drafts=only", "GET", undefined, 403);

    // The log belongs to the teacher who ran it.
    const path = api + "/runs/" + run.id;
    for (const outsider of [other.request, admin.request]) {
      await outsider(path, "GET", undefined, 404);
      await outsider(path + "/retry", "POST", {}, 404);
      assert.ok(!JSON.stringify(await outsider(api + "/runs")).includes(run.id));
    }
    for (const outsider of [learn, guardian.request]) {
      await outsider(path, "GET", undefined, 403);
      await outsider(path + "/retry", "POST", {}, 403);
    }
    const suspended = await actor("TEACHER");
    await db.user.update({ where: { id: suspended.userId }, data: { suspended: true } });
    await suspended.request(api + "/runs", "GET", undefined, 401);
    const [theirs] = (await other.request(api + "/preview", "POST", { courseIds: [BIO] })).courses;
    assert.deepEqual([theirs.action, theirs.classId, theirs.token], ["blocked", null, null]);
    assert.equal((await other.request(api)).courses.find((c) => c.id === BIO).importedClassId, null);

    // Retry copies the one missing file, then a re-run adds nothing.
    const { run: retried } = await teach(path + "/retry", "POST", {});
    assert.equal(retried.status, "DONE");
    assert.equal(await db.attachment.count({ where: { post: { classId } } }), 1);
    await teach(path + "/retry", "POST", {}, 409);
    const again = await preview(BIO);
    for (const tally of Object.values(again.counts)) assert.equal(tally.created + tally.updated + tally.failed, 0);

    await checkAsStudent({ db, actor, teach, preview, classId });

    // Releasing one announcement is a separate, reviewed step.
    const { posts } = await teach(base + "/stream?drafts=only");
    assert.equal(posts.length, 2);
    const item = base + "/stream/" + posts[0].id;
    const release = { publish: true, updatedAt: posts[0].updatedAt };
    await reader.request(item, "PATCH", release, 403);
    await other.request(item, "PATCH", release, 403);
    await teach(item, "PATCH", { ...release, updatedAt: new Date(0).toISOString() }, 409);
    await teach(item, "PATCH", release);
    await teach(item, "PATCH", release, 409);
    assert.equal((await reader.request(base + "/stream")).posts.length, 1);
    assert.equal(await db.notification.count({ where: { userId: reader.userId, type: "ANNOUNCEMENT" } }), 1);

    // Paging returns every hidden announcement once, and so does the stream.
    for (const [status, query] of [["DRAFT", "drafts=only&"], ["PUBLISHED", ""]]) {
      const createdAt = new Date();
      await db.post.createMany({ data: Array.from({ length: 7 }, (_, i) => ({
        classId, authorId: teacher.userId, type: "ANNOUNCEMENT", status, title: "Page " + i, createdAt,
        publishedAt: status === "DRAFT" ? null : createdAt,
      })) });
      const expected = await db.post.count({ where: { classId, type: "ANNOUNCEMENT", status } });
      const seen = [];
      let cursor = "";
      do {
        const page = await teach(base + "/stream?" + query + "limit=3" + (cursor && "&cursor=" + cursor));
        seen.push(...page.posts.map((p) => p.id));
        cursor = page.nextCursor;
      } while (cursor);
      assert.equal(seen.length, expected, status);
      assert.equal(new Set(seen).size, expected, status);
    }
    await db.post.deleteMany({ where: { classId, title: { startsWith: "Page " } } });

    await checkPage(origin, teacher.token);
    assert.equal(await db.class.count({ where: { googleCourseId: ALGEBRA, ownerId: teacher.userId } }), 1);
  } finally {
    await chmod(objects, 0o700).catch(() => {});
    await db.class.deleteMany({ where: { googleCourseId: { in: [BIO, ALGEBRA] } } });
    await db.user.deleteMany({ where: { email: { endsWith: "@demo.qlass" } } });
  }
}

/** Everything a student or guardian can read must be silent about hidden work. */
async function checkAsStudent({ db, actor, teach, preview, classId }) {
  const base = "/classes/" + classId;
  const alan = await db.user.findUniqueOrThrow({ where: { email: "alan.turing@demo.qlass" } });
  const pupil = await actor("STUDENT", alan);
  const parent = await actor("GUARDIAN");
  await db.classMembership.create({ data: { classId, userId: parent.userId, role: "GUARDIAN" } });
  const posts = await db.post.findMany({
    where: { classId }, include: { attachments: true, category: true, assignment: { include: { submissions: true } } },
  });
  const work = posts.find((p) => p.attachments.length);
  const mine = work.assignment.submissions.find((s) => s.studentId === alan.id);
  const theirFile = await db.attachment.create({ data: {
    fileName: "hidden-essay.txt", mimeType: "text/plain", size: 1, uploaderId: work.authorId, submissionId: mine.id,
    storageKey: "uploads/00000000-0000-4000-8000-000000000000/file.txt",
  } });
  const secrets = posts.flatMap((p) => [p.id, p.title, p.category?.name, p.dueDate?.toISOString(),
    ...p.attachments.map((a) => a.fileName)]).concat(mine.id, theirFile.fileName).filter(Boolean);
  const reads = ["/me/export", "/classes", base, base + "/classwork", base + "/stream", base + "/members",
    "/dashboard/upcoming", "/notifications"];
  for (const who of [pupil, parent]) {
    for (const path of reads) {
      const refused = who === parent && /(classwork|stream)$/.test(path);
      const body = JSON.stringify(await who.request(path, "GET", undefined, refused ? 403 : 200));
      for (const secret of secrets) assert.ok(!body.includes(secret), path + " reveals " + secret);
    }
    const item = "/assignments/" + work.id;
    await who.request(item, "GET", undefined, 404);
    await who.request(item + "/submissions", "GET", undefined, 403);
    await who.request(item + "/submit", "POST", {}, 403);
    await who.request(item + "/submit", "DELETE", undefined, 403);
    await who.request(base + "/grades/export", "GET", undefined, 403);
    for (const { storageKey } of [...work.attachments, theirFile]) {
      await who.request("/uploads/local?key=" + encodeURIComponent(storageKey), "GET", undefined, 403);
    }
  }
  assert.equal((await pupil.request(base)).class._count.posts, 0);

  // Once released, the student acts in Qlass and a later import leaves it be.
  const item = "/assignments/" + work.id;
  const { post } = await teach(item);
  await teach(item, "PATCH", { publish: true, updatedAt: post.updatedAt });
  assert.deepEqual((await pupil.request("/me/export")).submissions.map((s) => s.assignmentTitle), [work.title]);
  const reimport = async () => {
    const plan = await preview("demo-course-bio");
    const { run } = await teach("/import/classroom/import", "POST", {
      courses: [{ courseId: plan.courseId, name: plan.name, token: plan.token }],
    });
    assert.equal(run.status, "DONE");
  };
  const now = async () => (await pupil.request(item)).post.assignment.submissions[0];
  await pupil.request(item + "/submit", "DELETE");
  await reimport();
  assert.deepEqual([(await now()).status, (await now()).turnedInAt], ["ASSIGNED", null]);
  const { attachment } = await pupil.request("/uploads/sign", "POST", { fileName: "mine.txt", mimeType: "text/plain", size: 1 });
  await pupil.request(item + "/submit", "POST", { attachmentIds: [attachment.id] });
  const handedIn = await now();
  await reimport();
  assert.deepEqual(await now(), handedIn);
}

async function checkPage(origin, token) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = async (name) => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
      if (process.env.QLASS_SCREENSHOTS) {
        await page.screenshot({ path: join(process.env.QLASS_SCREENSHOTS, name + ".png"), fullPage: true });
      }
    };
    await page.context().addCookies([{ name: "next-auth.session-token", value: token, url: origin }]);
    await page.goto(origin + "/dashboard/import");
    await page.getByRole("checkbox", { name: /Algebra II/ }).check();
    await page.getByRole("button", { name: "Preview import" }).click();
    await page.getByText("Nothing has been written yet.").waitFor();
    await shot("import-preview");
    await page.getByRole("button", { name: "Import 1 course" }).click();
    await page.getByText("Imported", { exact: true }).waitFor();
    await shot("import-log");
    await page.getByRole("button", { name: "Back to courses" }).click();
    await page.getByRole("button", { name: /Some items failed/ }).click();
    await page.getByText("Organelle checklist.txt").waitFor();
    await page.getByText("Retried in a later import.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Retry failed items" }).count(), 0);
    await shot("import-failures");
    await page.getByRole("link", { name: "Open class" }).click();
    await page.getByText("Hidden", { exact: true }).first().waitFor();
    await page.getByRole("link", { name: "Stream" }).click();
    await page.getByRole("button", { name: "Post to class" }).waitFor();
    await shot("stream-drafts");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
