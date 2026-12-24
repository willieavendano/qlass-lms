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
  await promisify(execFile)("npx", ["tsx", "tests/classroom-import-engine.ts"], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, QLASS_TEST_DATABASE: "1",
      DATABASE_URL: url.href, DIRECT_URL: url.href, STORAGE_PROVIDER: "local", UPLOAD_DIR: uploadDir },
    timeout: 60000,
  });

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

    await checkPage(origin, teacher.token);
    assert.equal(await db.class.count({ where: { googleCourseId: ALGEBRA, ownerId: teacher.userId } }), 1);
  } finally {
    await chmod(objects, 0o700).catch(() => {});
    await db.class.deleteMany({ where: { googleCourseId: { in: [BIO, ALGEBRA] } } });
    await db.user.deleteMany({ where: { email: { endsWith: "@demo.qlass" } } });
  }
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
