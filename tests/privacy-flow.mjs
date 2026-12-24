import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Notices for every kind of viewer, deactivation that keeps the class record,
// and an audit entry for each personal-data export.
export async function checkPrivacy({ db, actor, origin }) {
  const admin = await actor("ADMIN");
  const owner = await actor("TEACHER");
  const colleague = await actor("TEACHER");
  const outsider = await actor("TEACHER");
  const student = await actor("STUDENT");
  const guardian = await actor("GUARDIAN");
  const classId = randomUUID();
  await db.class.create({ data: {
    id: classId, joinCode: classId, ownerId: owner.userId, name: "Chemistry",
    memberships: { create: [
      { userId: owner.userId, role: "OWNER" },
      { userId: colleague.userId, role: "TEACHER" },
      { userId: student.userId, role: "STUDENT" },
      { userId: guardian.userId, role: "GUARDIAN" },
    ] },
  } });
  const settings = await db.systemSettings.findUnique({ where: { id: "default" } });
  const exportsBy = (who) => db.dataExport.findMany({ where: { actorId: who.userId } });
  const gradesCsv = "/classes/" + classId + "/grades/export";
  const account = (who) => "/admin/users/" + who.userId;

  try {
    // Notice settings are writable by admins only.
    for (const who of [owner, student, guardian]) {
      await who.request("/admin/privacy", "PATCH", { alphaMode: false }, 403);
    }
    await admin.request("/admin/privacy", "PATCH", { aiApiKeyEnc: "x" }, 400);
    const { notice } = await admin.request("/admin/privacy", "PATCH", {
      alphaMode: true, privacyContactName: "Synthetic Office", privacyContactEmail: "privacy@example.invalid",
    });
    assert.deepEqual(Object.keys(notice).sort(), ["alphaMode", "privacyContactEmail", "privacyContactName"]);

    // Graded but unreturned work stays out of the student's own export.
    const { post } = await owner.request("/assignments", "POST", { classId, title: "Titration", points: 10, publish: true }, 201);
    const { submission } = await student.request("/assignments/" + post.id + "/submit", "POST", { textResponse: "My answer" });
    const grade = (data) => owner.request("/grades/" + submission.id, "PATCH", data);
    await grade({ points: 7, feedback: "draft feedback", privateComment: "teacher-only note" });
    const before = await student.request("/me/export");
    assert.equal(before.submissions[0].textResponse, "My answer");
    assert.equal(before.submissions[0].grade, null);
    assert.doesNotMatch(JSON.stringify(before), /draft feedback|teacher-only note/);
    await grade({ returnToStudent: true });
    const after = await student.request("/me/export");
    assert.deepEqual(after.submissions[0].grade, { points: 7, maxPoints: 10, feedback: "draft feedback" });
    assert.doesNotMatch(JSON.stringify(after), /teacher-only note/);
    assert.deepEqual((await exportsBy(student)).map((e) => [e.kind, e.subjectId]), Array(2).fill(["ACCOUNT", student.userId]));

    // Refused exports are neither released nor logged.
    for (const who of [student, guardian, outsider, admin]) await who.request(gradesCsv, "GET", undefined, 403);
    assert.equal((await exportsBy(outsider)).length + (await exportsBy(admin)).length, 0);
    const report = await owner.request(gradesCsv);
    assert.match(report, /70\.0%/);
    assert.deepEqual((await exportsBy(owner)).map((e) => [e.kind, e.subjectId]), [["CLASS_GRADES", classId]]);

    // The owner cannot delete the account. An admin deactivates it instead.
    const { email } = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });
    const refusal = await owner.request("/me", "DELETE", { confirmEmail: email }, 409);
    assert.match(refusal.error, /Ask an admin to deactivate/);
    await outsider.request(account(owner), "PATCH", { suspended: true }, 403);
    const covered = await admin.request(account(owner), "PATCH", { suspended: true });
    assert.equal(covered.classesWithoutTeacher, 0);
    for (const path of ["/classes", "/classes/" + classId, gradesCsv, "/me/export"]) {
      await owner.request(path, "GET", undefined, 401);
    }
    assert.equal((await exportsBy(owner)).length, 1);

    // The student leaves too. A remaining teacher can reproduce the same report.
    await admin.request(account(student), "PATCH", { suspended: true });
    await student.request("/me/export", "GET", undefined, 401);
    assert.equal(await colleague.request(gradesCsv), report);
    const kept = await db.grade.findUniqueOrThrow({ where: { submissionId: submission.id } });
    assert.equal(kept.graderId, owner.userId);
    assert.equal(kept.privateComment, "teacher-only note");
    const last = await admin.request(account(colleague), "PATCH", { suspended: true });
    assert.equal(last.classesWithoutTeacher, 1);
    const [change] = await db.accountChange.findMany({ where: { targetId: owner.userId } });
    assert.equal(change.actorId, admin.userId);
    assert.deepEqual([change.before.suspended, change.after.suspended], [false, true]);
    for (const who of [owner, student, colleague]) await admin.request(account(who), "PATCH", { suspended: false });
    assert.equal(await owner.request(gradesCsv), report);

    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(7000);
      const foreign = new Set();
      // Next's sign-in redirect names this same server localhost.
      const own = [origin, origin.replace("127.0.0.1", "localhost")];
      page.on("request", (r) => {
        const url = new URL(r.url());
        if (/^https?:$/.test(url.protocol) && !own.includes(url.origin)) foreign.add(url.href);
      });
      const login = async (user) => {
        await page.context().clearCookies();
        if (user) await page.context().addCookies([{ name: "next-auth.session-token", value: user.token, url: origin }]);
      };
      const main = () => page.getByRole("main");

      const readNotice = async (user) => {
        await login(user);
        const res = await page.goto(origin + "/privacy");
        assert.equal(res.status(), 200);
        assert.equal(page.url(), origin + "/privacy");
        await main().getByRole("link", { name: "privacy@example.invalid" }).waitFor();
        await main().getByText("This site is an alpha test.").waitFor();
        return main().innerText();
      };
      const publicText = await readNotice(null);
      for (const user of [student, guardian, owner, admin]) assert.equal(await readNotice(user), publicText);

      // Signed-out visitors can reach it before they hand over any data.
      await login(null);
      for (const path of ["/", "/login", "/register"]) {
        await page.goto(origin + path);
        assert.ok(await main().locator('a[href="/privacy"]').count(), path);
      }

      const classPage = origin + "/class/" + classId + "/people";
      for (const user of [student, guardian, owner]) {
        await login(user);
        await page.goto(classPage);
        await page.getByText("Alpha test.").waitFor();
        await page.getByRole("link", { name: /What Qlass stores/ }).waitFor();
        assert.equal(await main().getByText(/Alpha mode|Privacy contact/).count(), 0);
        await page.goto(origin + "/admin/privacy");
        await page.waitForURL(origin + "/dashboard");
        assert.doesNotMatch(await page.content(), /Account changes and exports/);
      }
      await page.goto(origin + "/class/" + classId + "/settings");
      await page.getByRole("heading", { name: "Class data" }).waitFor();

      await login(admin);
      await page.goto(origin + "/admin/privacy");
      await page.getByText("Alpha mode on").waitFor();
      await page.getByRole("cell", { name: "Class " + classId }).first().waitFor();
      await page.getByRole("cell", { name: "Deactivated account" }).first().waitFor();
      assert.doesNotMatch(await main().innerText(), /Chemistry|teacher-only note/);
      await page.getByRole("checkbox", { name: /Alpha mode/ }).uncheck();
      await page.getByRole("button", { name: "Save" }).click();
      await page.getByText("Alpha mode off").waitFor();
      await login(student);
      await page.goto(classPage);
      await page.getByRole("link", { name: /What Qlass stores/ }).waitFor();
      assert.equal(await page.getByText("Alpha test.").count(), 0);

      assert.deepEqual([...foreign], [], "The app contacted another origin");
    } finally {
      await browser.close();
    }

    // Deleting an account leaves a minimal entry with no name or address.
    const leaver = await actor("STUDENT");
    const { email: leaverEmail } = await db.user.findUniqueOrThrow({ where: { id: leaver.userId } });
    await leaver.request("/me", "DELETE", { confirmEmail: leaverEmail });
    const [removal] = await db.accountChange.findMany({ where: { targetId: leaver.userId } });
    assert.deepEqual(removal.after, { deleted: true });
    assert.ok(!JSON.stringify(removal).includes(leaverEmail));
  } finally {
    await db.class.deleteMany({ where: { id: classId } });
    await db.dataExport.deleteMany({ where: { subjectId: { in: [classId, student.userId] } } });
    const { alphaMode = true, privacyContactName = null, privacyContactEmail = null } = settings ?? {};
    await db.systemSettings.updateMany({ where: { id: "default" }, data: { alphaMode, privacyContactName, privacyContactEmail } });
  }
}
