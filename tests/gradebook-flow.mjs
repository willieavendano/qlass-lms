import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

// The gradebook contract, end to end, and who may see any of it.
export async function checkGradebook({ db, actor, origin }) {
  const teacher = await actor("TEACHER");
  const coTeacher = await actor("TEACHER");
  const student = await actor("STUDENT");
  const classmate = await actor("STUDENT");
  const guardian = await actor("GUARDIAN");
  const outsider = await actor("TEACHER");
  const suspended = await actor("TEACHER");
  const teach = teacher.request;
  const classId = randomUUID();
  const otherClassId = randomUUID();
  await db.class.create({ data: {
    id: classId, joinCode: classId, ownerId: teacher.userId, name: "Gradebook",
    memberships: { create: [
      { userId: teacher.userId, role: "OWNER" },
      { userId: coTeacher.userId, role: "TEACHER" },
      { userId: suspended.userId, role: "TEACHER" },
      { userId: student.userId, role: "STUDENT" },
      { userId: classmate.userId, role: "STUDENT" },
      { userId: guardian.userId, role: "GUARDIAN" },
    ] },
  } });
  await db.class.create({ data: {
    id: otherClassId, joinCode: otherClassId, ownerId: outsider.userId, name: "Elsewhere",
    memberships: { create: { userId: outsider.userId, role: "OWNER" } },
  } });
  await db.user.update({ where: { id: suspended.userId }, data: { suspended: true } });

  const base = "/classes/" + classId;
  const book = base + "/gradebook";
  const items = book + "/items";
  const scores = book + "/scores";
  const policy = book + "/policy";
  const grid = async () => {
    const data = await teach(book);
    const row = data.students.find((s) => s.id === student.userId);
    return { ...data, row, cell: (id) => row.cells.find((c) => c.itemId === id) };
  };
  const overall = async () => (await grid()).row.overall;

  try {
    // Two assignments through the existing submit and grade flow.
    const assign = async (who, title, points) =>
      (await who.request("/assignments", "POST", { classId, title, points, publish: true }, 201)).post;
    const practice = await assign(teacher, "Practice 1", 4);
    const lab = await assign(teacher, "Lab 1", 10);
    const turnIn = async (post) =>
      (await student.request("/assignments/" + post.id + "/submit", "POST", { textResponse: "Work" })).submission.id;
    const practiceWork = await turnIn(practice);
    const labWork = await turnIn(lab);
    const grade = (id, data) => teach("/grades/" + id, "PATCH", data);

    // A grade that predates this feature has no history and still counts.
    await db.grade.create({ data: {
      submissionId: labWork, graderId: teacher.userId, points: 9, maxPoints: 10, returnedAt: new Date(),
      returnedSnapshot: { points: 9, maxPoints: 10, feedback: null }, privateComment: "PRIVATE-NOTE",
    } });
    assert.equal(await overall(), "90.0");
    assert.equal(await db.gradeItem.count({ where: { classId } }), 0, "reading must not create rows");

    await grade(practiceWork, { points: 2, privateComment: "PRIVATE-NOTE" });
    let view = await grid();
    assert.equal(view.cell(practice.assignment.id).state, "NOT_RETURNED");
    assert.equal(view.row.overall, "90.0", "an unreturned score must not count");
    await Promise.all([1, 2].map(() => grade(practiceWork, { points: 3, returnToStudent: true })));
    const practiceQuery = scores + "?assignmentId=" + practice.assignment.id + "&studentId=" + student.userId;
    let { entries } = await teach(practiceQuery);
    assert.deepEqual(entries.map((e) => [e.previousPoints, e.points, e.returned]), [["2", "3", true], [null, "2", false]]);

    // 40% practice and 60% lab.
    const { format: _format, ...defaults } = view.policy.rules;
    const rules = { ...defaults, rounding: { mode: "HALF_UP", decimals: 0 }, categories: [
      { name: "Practice", weight: "40" }, { name: "Lab", weight: "60" },
    ] };
    await teach(policy, "POST", { baseVersion: 0, rules: { ...rules, categories: [{ name: "Lab", weight: "60" }] } }, 400);
    const first = await teach(policy, "POST", { baseVersion: 0, rules }, 201);
    const [practiceKey, labKey] = first.rules.categories.map((c) => c.key);
    await teach(policy, "POST", { baseVersion: 0, rules }, 409);
    assert.equal(await overall(), null, "uncategorized work must not count");
    assert.deepEqual((await grid()).items[0].issues, ["UNCATEGORIZED"]);
    const edit = (data, status) => teach(items, "PATCH", data, status);
    await edit({ assignmentId: practice.assignment.id, categoryKey: practiceKey });
    await edit({ assignmentId: lab.assignment.id, categoryKey: labKey });
    await edit({ assignmentId: lab.assignment.id, categoryKey: "unknown" }, 400);
    await edit({ assignmentId: lab.assignment.id, title: "Renamed" }, 400);
    assert.equal(await overall(), "84");

    // A paper practice with no submission behind it.
    const { itemId } = await teach(items, "POST", { title: "Paper practice", maxPoints: 4, categoryKey: practiceKey }, 201);
    const target = { itemId, studentId: student.userId };
    const score = (data, status) => teach(scores, "POST", { ...target, action: "SCORE", ...data }, status);
    assert.equal(await overall(), "84", "an empty cell must not be a zero");
    assert.equal((await grid()).cell(itemId).state, "MISSING");
    await score({ points: 0, returned: false });
    assert.equal(await overall(), "84");
    assert.equal((await grid()).cell(itemId).state, "NOT_RETURNED");
    await score({ points: 5, returned: true }, 400);
    await score({ points: 0, returned: true });
    await score({ points: 0, returned: true });
    assert.equal(await overall(), "69");
    const csv = await teach(base + "/grades/export");
    assert.match(csv.split("\r\n")[0], /^Student,Email,Practice 1 \(\/4\),Lab 1 \(\/10\),Points Earned,Points Possible,Overall %,Paper practice \(\/4\),Practice % \(weight 40\),Lab % \(weight 60\),Calculated %,Calculation notes,Policy version$/);
    const csvRow = csv.split("\r\n").find((line) => line.includes(",69%,"));
    // The original columns still show the plain points ratio, 12 of 14.
    assert.match(csvRow, /,3,9,12,14,85\.7%,0,38%,90%,69%,,1$/);

    await teach(scores, "POST", { ...target, action: "EXCUSE" }, 400);
    await teach(scores, "POST", { ...target, action: "EXCUSE", reason: "Absent" });
    assert.equal(await overall(), "84");
    assert.equal((await grid()).cell(itemId).state, "EXCUSED");
    await teach(scores, "POST", { ...target, action: "UNEXCUSE", reason: "Made up" });
    assert.equal(await overall(), "69");
    await edit({ itemId, counts: false });
    assert.equal(await overall(), "84");
    assert.equal((await grid()).cell(itemId).state, "EXCLUDED");
    await edit({ itemId, counts: true });

    // Changing a returned score takes a reason; every step stays on record.
    await score({ points: 2, returned: true }, 400);
    await score({ points: 2, returned: true, reason: "Marked wrong" });
    entries = (await teach(scores + "?itemId=" + itemId + "&studentId=" + student.userId)).entries;
    assert.deepEqual(entries.map((e) => e.kind), ["SCORE", "UNEXCUSE", "EXCUSE", "SCORE", "SCORE"]);
    assert.equal(entries[0].reason, "Marked wrong");
    assert.equal(entries[0].previousPoints, "0");
    await edit({ itemId, maxPoints: 8 }, 409);
    await assert.rejects(db.scoreEntry.updateMany({ where: { gradeItemId: itemId }, data: { points: 4 } }), /append-only/);
    await assert.rejects(db.gradingPolicyVersion.updateMany({ where: { classId }, data: { version: 9 } }), /append-only/);

    // Submission scores stay with the grading page, which records the reason.
    const linked = { assignmentId: practice.assignment.id, studentId: student.userId };
    await teach(scores, "POST", { ...linked, action: "SCORE", points: 0, returned: true }, 409);
    await grade(practiceWork, { points: 4, returnToStudent: true, reason: "Regraded" });
    assert.equal((await teach(practiceQuery)).entries[0].reason, "Regraded");
    await grade(practiceWork, { points: 1, feedback: "PRIVATE-DRAFT" });
    view = await grid();
    assert.equal(view.cell(practice.assignment.id).points, 4);
    assert.equal(view.cell(practice.assignment.id).draft.points, 1);

    // A new policy version leaves the first one as it was.
    const second = { ...rules, categories: first.rules.categories.map((c) => ({ ...c, weight: "50" })) };
    await teach(policy, "POST", { baseVersion: 1, rules: second }, 201);
    const { versions } = await teach(policy);
    assert.deepEqual(versions.map((v) => v.version), [2, 1]);
    assert.deepEqual(versions[1].rules, first.rules);

    // Only teachers of this class reach any of it, by any route.
    const everyRoute = [
      [book], [items, "POST", { title: "X" }], [items, "PATCH", { itemId, counts: false }],
      [policy], [policy, "POST", { baseVersion: 2, rules }],
      [scores + "?itemId=" + itemId + "&studentId=" + student.userId],
      [scores, "POST", { ...target, action: "SCORE", points: 4, returned: true, reason: "X" }],
      [base + "/grades/export"],
    ];
    for (const [path, method = "GET", body] of everyRoute) {
      for (const who of [student, guardian, outsider]) await who.request(path, method, body, 403);
      await suspended.request(path, method, body, 401);
    }
    // A teacher elsewhere cannot reach in through their own class.
    const elsewhere = "/classes/" + otherClassId + "/gradebook";
    await outsider.request(elsewhere + "/items", "PATCH", { itemId, counts: false }, 404);
    await outsider.request(elsewhere + "/items", "PATCH", { assignmentId: lab.assignment.id, counts: false }, 404);
    await outsider.request(elsewhere + "/scores", "POST", { ...target, action: "SCORE", points: 4, returned: true }, 404);
    assert.deepEqual((await outsider.request(elsewhere + "/scores?itemId=" + itemId + "&studentId=" + student.userId)).entries, []);
    await teach(scores, "POST", { itemId, studentId: guardian.userId, action: "SCORE", points: 1, returned: true }, 404);

    // Student surfaces hold the last returned grade and nothing from here.
    const seen = JSON.stringify([
      await student.request("/assignments/" + practice.id), await student.request(base + "/classwork"),
      await student.request(base), await student.request("/me/export"),
    ]);
    assert.doesNotMatch(seen, /PRIVATE|Regraded|Marked wrong|Paper practice|categoryKey|gradeItem|previousPoints/);
    assert.equal((await student.request("/assignments/" + practice.id)).post.assignment.submissions[0].grade.points, 4);
    // Teachers get no private notes from the grid either: it has no use for them.
    assert.doesNotMatch(JSON.stringify([await teach(book), await teach(base + "/grades/export")]), /PRIVATE/);

    // A zero for work never handed in survives its author's account.
    const quiz = await assign(coTeacher, "Quiz", 5);
    await coTeacher.request(scores, "POST", {
      assignmentId: quiz.assignment.id, studentId: classmate.userId, action: "SCORE", points: 0, returned: true,
    });
    const remove = async (who) => {
      const { email } = await db.user.findUniqueOrThrow({ where: { id: who.userId } });
      await who.request("/me", "DELETE", { confirmEmail: email });
    };
    await remove(coTeacher);
    const kept = (await grid()).items.find((i) => i.title === "Quiz");
    assert.equal(kept.assignmentId, null);
    const history = (await teach(scores + "?itemId=" + kept.id + "&studentId=" + classmate.userId)).entries;
    assert.deepEqual(history.map((e) => [e.points, e.actor]), [["0", "Account removed"]]);
    await remove(classmate);
    assert.equal(await db.scoreEntry.count({ where: { studentId: classmate.userId } }), 0);

    await checkArrivingWork({ db, teacher, student });
    await checkPage({ origin, classId, teacher, student });
  } finally {
    await db.class.deleteMany({ where: { id: { in: [classId, otherClassId] } } });
  }
}

// Work can arrive after a score, before a grade, or on an assignment with no points.
async function checkArrivingWork({ db, teacher, student }) {
  const classId = randomUUID();
  const teach = teacher.request;
  await db.class.create({ data: {
    id: classId, joinCode: classId, ownerId: teacher.userId, name: "Arriving work",
    memberships: { create: [
      { userId: teacher.userId, role: "OWNER" }, { userId: student.userId, role: "STUDENT" },
    ] },
  } });
  const book = "/classes/" + classId + "/gradebook";
  const assign = async (title, points, dueDate) => (await teach("/assignments", "POST", {
    classId, title, points, dueDate, publish: true,
  }, 201)).post;
  const turnIn = async (post) => (await student.request(
    "/assignments/" + post.id + "/submit", "POST", { textResponse: "Work" })).submission.id;
  const row = async () => (await teach(book)).students[0];
  const cell = async (post) => (await row()).cells.find((c) => c.itemId === post.assignment.id);
  try {
    const paper = await assign("Paper test", 10);
    const target = { assignmentId: paper.assignment.id, studentId: student.userId };
    const score = (data, status) => teach(book + "/scores", "POST", { ...target, action: "SCORE", ...data }, status);
    const history = async () => (await teach(book + "/scores?" + new URLSearchParams(target))).entries;
    await score({ points: 8, returned: true });
    const upload = await turnIn(paper);
    await teach("/grades/" + upload, "PATCH", { feedback: "Thanks", returnToStudent: true });
    assert.equal((await row()).overall, "80.0", "feedback alone must not remove a score");
    assert.equal((await cell(paper)).state, "SCORED");
    assert.equal((await history()).length, 1, "feedback alone is not a score change");
    await score({ points: 7, returned: true, reason: "Rechecked" });
    assert.equal((await row()).overall, "70.0");
    // A real grade on the submission then takes over and keeps the old value.
    await teach("/grades/" + upload, "PATCH", { points: 9, returnToStudent: true });
    assert.equal((await row()).overall, "90.0");
    assert.deepEqual((await history()).map((e) => [e.previousPoints, e.points]), [["7", "9"], ["8", "7"], [null, "8"]]);
    await score({ points: 1, returned: true, reason: "X" }, 409);

    // Handed in on time, and the due date passed before the teacher graded it.
    const essay = await assign("Essay", 10, new Date(Date.now() + 86400000).toISOString());
    assert.equal((await cell(essay)).state, "MISSING");
    await turnIn(essay);
    await db.post.update({ where: { id: essay.id }, data: { dueDate: new Date(Date.now() - 86400000) } });
    const { format: _format, ...rules } = (await teach(book)).policy.rules;
    await teach(book + "/policy", "POST", { baseVersion: 0, rules: { ...rules, missingWork: "WITHHOLD_OVERALL" } }, 201);
    assert.deepEqual([(await cell(essay)).state, (await cell(essay)).notes], ["NOT_GRADED", []]);
    assert.equal((await row()).overall, "90.0", "a grading backlog must not withhold a grade");
    assert.match(await teach("/classes/" + classId + "/grades/export"), /Not graded: Essay/);

    // The grade route stores 100 when an assignment has no points.
    const noPoints = await assign("No points", 10);
    await db.post.update({ where: { id: noPoints.id }, data: { points: null } });
    await teach("/grades/" + (await turnIn(noPoints)), "PATCH", { points: 8, returnToStudent: true });
    const unscaled = await cell(noPoints);
    assert.deepEqual([unscaled.counted, unscaled.notes], [false, ["MISSING_MAXIMUM"]]);
    assert.equal((await row()).overall, "90.0");
  } finally {
    await db.class.deleteMany({ where: { id: classId } });
  }
}

async function checkPage({ origin, classId, teacher, student }) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const open = async (token) => {
      await context.clearCookies();
      await context.addCookies([{ name: "next-auth.session-token", value: token, url: origin }]);
      await page.goto(origin + "/class/" + classId + "/gradebook");
    };
    await open(teacher.token);
    await page.getByRole("link", { name: "Grades", exact: true }).waitFor();
    // Latest state: practice 4/4 and 2/4, lab 9/10, weighted 50/50.
    await page.getByRole("cell", { name: "83%", exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "page must not scroll sideways");
    // On a phone the pinned name must leave every score within reach of a tap.
    const name = await page.locator("tbody th").first().boundingBox();
    assert.ok(name.width <= 160, "pinned column is " + name.width + "px wide");
    for (const target of await page.locator("tbody td button").all()) await target.click({ trial: true });
    await page.getByRole("button", { name: /Paper practice: scored/ }).click();
    await page.getByText("Marked wrong", { exact: false }).waitFor();
    await page.getByLabel(/^Reason/).fill("Checked again");
    // Neither an unreadable number nor an empty box may clear the score.
    const points = page.getByLabel(/^Points/);
    for (const [text, message] of [["8e", /isn.t a number/], ["", /Enter a score/]]) {
      await points.fill("");
      await points.pressSequentially(text);
      await page.getByRole("button", { name: "Return score" }).click();
      await page.getByText(message).waitFor();
    }
    await points.fill("4");
    await page.getByRole("button", { name: "Return score" }).click();
    await page.getByRole("cell", { name: "95%", exact: true }).waitFor();
    // Clearing is its own action.
    const paper = page.getByRole("button", { name: /Paper practice:/ });
    await paper.click();
    await page.getByLabel(/^Reason/).fill("Entered for the wrong student");
    await page.getByRole("button", { name: "Clear score" }).click();
    await page.getByRole("button", { name: /Paper practice: missing/ }).waitFor();
    await page.getByRole("button", { name: "Grading policy" }).click();
    await page.getByRole("button", { name: "Save as version 3" }).click();
    await page.getByText("Policy version 3.").waitFor();
    // Last, so that it cannot change what the checks above ran against.
    if (process.env.GRADEBOOK_SCREENSHOT) {
      await page.screenshot({ path: process.env.GRADEBOOK_SCREENSHOT, fullPage: true });
    }
    await open(student.token);
    await page.getByText("Teacher access required").waitFor();
    assert.equal(await page.getByRole("link", { name: "Grades", exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
