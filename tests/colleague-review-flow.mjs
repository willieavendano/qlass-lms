import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// A colleague's review reads one saved version and advises. It must never
// release content, widen access, or carry over to an edited version.
export async function checkColleagueReview({ db, actor, origin, drafts }) {
  const owner = await actor("TEACHER");
  const coTeacher = await actor("TEACHER");
  const reviewer = await actor("TEACHER");
  const admin = await actor("ADMIN");
  const unrelated = await actor("TEACHER");
  const student = await actor("STUDENT");
  const guardian = await actor("GUARDIAN");
  const staffGuardian = await actor("TEACHER");
  const classId = randomUUID();
  const emailOf = async (who) => (await db.user.findUniqueOrThrow({ where: { id: who.userId } })).email;
  await db.user.update({ where: { id: owner.userId }, data: { name: "Sample Teacher" } });
  await db.user.update({ where: { id: reviewer.userId }, data: { name: "Sample Reviewer" } });
  await db.user.update({ where: { id: student.userId }, data: { name: "Roster Learner" } });
  await db.class.create({ data: {
    id: classId, joinCode: classId, ownerId: owner.userId, name: "Mechanics",
    memberships: { create: [
      { userId: owner.userId, role: "OWNER" },
      { userId: coTeacher.userId, role: "TEACHER" },
      { userId: student.userId, role: "STUDENT" },
      { userId: guardian.userId, role: "GUARDIAN" },
      { userId: staffGuardian.userId, role: "GUARDIAN" },
    ] },
  } });

  const builds = "/classes/" + classId + "/agent/runs";
  const notices = (who) => db.notification.count({ where: { userId: who.userId } });
  try {
    const content = structuredClone(drafts);
    content.material = { title: "Momentum", body: "First line.\nSecond line." };
    const { run: first } = await owner.request(builds, "POST", { drafts: content }, 201);
    const other = structuredClone(content);
    other.material = { title: "Unshared draft", body: "Not for review." };
    const { run: unshared } = await owner.request(builds, "POST", { drafts: other }, 201);
    // Stand in for a generated unit: provider details exist and must not leak.
    const outline = { title: "Momentum unit", objectives: ["Predict collisions"], lessons: [{ title: "Impulse", summary: "Force over time" }] };
    await db.agentRun.update({
      where: { id: first.id },
      data: { outline, model: "openai:private-model", kind: "UNIT_BUILD", updatedAt: new Date(first.updatedAt) },
    });
    const unit = builds + "/" + first.id;
    const ask = async (who, email, expected, version = first.updatedAt, message) =>
      who.request(unit + "/reviews", "POST", { version, reviewerEmail: email, ...(message ? { message } : {}) }, expected);

    // Who may ask, and who may be asked.
    const reviewerEmail = await emailOf(reviewer);
    for (const who of [student, guardian, unrelated, admin]) {
      await ask(who, reviewerEmail, 403);
      await who.request(unit + "/reviews", "GET", undefined, 403);
    }
    const refusals = new Set();
    for (const email of [await emailOf(student), await emailOf(guardian), await emailOf(staffGuardian), "missing@example.invalid"]) {
      refusals.add((await ask(owner, email, 400)).error);
    }
    assert.equal(refusals.size, 1, "refusals must not reveal which accounts exist");
    await ask(owner, await emailOf(owner), 400);
    await ask(owner, reviewerEmail, 409, new Date(Date.parse(first.updatedAt) - 1).toISOString());
    assert.equal(await db.colleagueReview.count({ where: { revision: { runId: first.id } } }), 0);

    // Concurrent retries make one request and one notice.
    const asked = await Promise.all([1, 2, 3].map(() =>
      fetch(origin + "/api" + unit + "/reviews", {
        method: "POST",
        headers: { cookie: "next-auth.session-token=" + owner.token, "content-type": "application/json" },
        body: JSON.stringify({ version: first.updatedAt, reviewerEmail, message: "Check the lab timing." }),
      }).then(async (r) => [r.status, (await r.json()).id])));
    assert.deepEqual(asked.map(([s]) => s).sort(), [200, 200, 201]);
    assert.equal(new Set(asked.map(([, id]) => id)).size, 1);
    assert.equal(await notices(reviewer), 1);
    const reviewId = asked[0][1];
    const path = "/reviews/" + reviewId;

    // The reviewer sees this version and nothing around it.
    const inbox = (await reviewer.request("/reviews")).reviews;
    assert.deepEqual(inbox.map((r) => [r.id, r.title, r.state]), [[reviewId, "Momentum unit", "REQUESTED"]]);
    const { review } = await reviewer.request(path);
    assert.deepEqual(review.drafts, content);
    assert.deepEqual(review.context.objectives, outline.objectives);
    assert.equal(review.context.origin, "AI");
    assert.equal(review.events[0].body, "Check the lab timing.");
    const seen = JSON.stringify(review) + JSON.stringify(inbox);
    for (const secret of ["private-model", "Unshared draft", "Roster Learner", classId, first.id, unshared.id, student.userId]) {
      assert.ok(!seen.includes(secret), "review leaks " + secret);
    }
    const version = encodeURIComponent(first.updatedAt);
    for (const direct of [
      "/classes/" + classId, "/classes/" + classId + "/members", "/classes/" + classId + "/classwork",
      "/classes/" + classId + "/grades/export", "/classes/" + classId + "/stream",
      builds, unit, builds + "/" + unshared.id, unit + "/reviews", unit + "/openmaic?version=" + version,
    ]) await reviewer.request(direct, "GET", undefined, 403);
    await reviewer.request(unit, "PATCH", { updatedAt: first.updatedAt, drafts: content }, 403);
    await reviewer.request(unit + "/publish", "POST", { updatedAt: first.updatedAt }, 403);
    assert.equal(await db.classMembership.count({ where: { userId: reviewer.userId } }), 0);

    // Nobody else gets in by direct link, administrators included.
    const decide = (decision, body) => ({ action: "decide", decision, ...(body ? { body } : {}) });
    for (const who of [student, guardian, unrelated, admin, staffGuardian]) {
      await who.request(path, "GET", undefined, 404);
      await who.request(path, "POST", decide("APPROVED"), 404);
    }
    for (const who of [student, guardian]) await who.request("/reviews", "GET", undefined, 403);
    assert.equal((await unrelated.request("/reviews")).reviews.length, 0);
    for (const page of ["/reviews", "/reviews/" + reviewId, "/api/reviews/" + reviewId]) {
      const res = await fetch(origin + page, { redirect: "manual" });
      assert.ok([307, 401].includes(res.status), page + " returned " + res.status);
    }
    await owner.request(path, "POST", decide("APPROVED"), 403);
    await coTeacher.request(path, "POST", decide("APPROVED"), 403);
    await reviewer.request(path, "POST", { action: "withdraw" }, 403);

    // Losing the staff role or the account closes the door at once.
    const setUser = (data) => db.user.update({ where: { id: reviewer.userId }, data });
    await setUser({ systemRole: "STUDENT" });
    await reviewer.request(path, "GET", undefined, 404);
    await setUser({ systemRole: "TEACHER", suspended: true });
    await reviewer.request(path, "GET", undefined, 401);
    await setUser({ suspended: false });
    await reviewer.request(path);

    // One notice per event, even when the same comment or decision is resent.
    const before = await notices(owner);
    const comment = { action: "comment", key: randomUUID(), body: "Which cart mass?" };
    await Promise.all([reviewer.request(path, "POST", comment), reviewer.request(path, "POST", comment)]);
    assert.equal(await notices(owner), before + 1);
    await reviewer.request(path, "POST", decide("CHANGES_REQUESTED"), 400);
    const changes = decide("CHANGES_REQUESTED", "State the cart mass.");
    await Promise.all([reviewer.request(path, "POST", changes), reviewer.request(path, "POST", changes)]);
    await reviewer.request(path, "POST", decide("APPROVED"), 409);
    assert.equal(await notices(owner), before + 2);
    assert.equal(await notices(reviewer), 1);
    assert.doesNotMatch(
      JSON.stringify(await db.notification.findMany({ where: { userId: owner.userId } })),
      /cart mass/, "notices must not carry review text");

    // An edit is a new version: the old outcome does not follow it.
    const status = async () => (await owner.request(builds)).runs.find((r) => r.id === first.id).colleagueReview;
    assert.deepEqual(await status(), { state: "CHANGES_REQUESTED", current: true });
    const revised = structuredClone(content);
    revised.material.body = "First line.\nUse a 0.5 kg cart.";
    const { run: second } = await owner.request(unit, "PATCH", { updatedAt: first.updatedAt, drafts: revised });
    assert.deepEqual(await status(), { state: "CHANGES_REQUESTED", current: false });
    const old = (await reviewer.request(path)).review;
    assert.equal(old.current, false);
    assert.deepEqual(old.drafts, content, "the reviewed version is immutable");
    assert.ok(!JSON.stringify(old).includes("0.5 kg"), "an unshared later version must not leak");
    await ask(owner, reviewerEmail, 409);

    const { id: secondId } = await ask(owner, reviewerEmail, 201, second.updatedAt);
    const secondPath = "/reviews/" + secondId;
    const latest = (await reviewer.request(secondPath)).review;
    assert.deepEqual(latest.previous.changes.map((c) => c.label), ["Material"]);
    assert.deepEqual(latest.previous.changes[0].lines.map((l) => [l.kind, l.text]), [
      ["same", "First line."], ["removed", "Second line."], ["added", "Use a 0.5 kg cart."],
    ]);

    await withBrowser(origin, async ({ page, as, fits }) => {
      for (const width of [390, 1240]) {
        await page.setViewportSize({ width, height: 844 });
        await as(reviewer, secondPath);
        await page.getByRole("heading", { name: "Changes since the last review" }).waitFor();
        assert.match(await page.locator("ins").innerText(), /Use a 0.5 kg cart/);
        assert.match(await page.locator("del").innerText(), /Second line/);
        await fits();
      }
    });

    // Approval is advice: nothing is posted and the release token is untouched.
    await reviewer.request(secondPath, "POST", decide("APPROVED"));
    assert.deepEqual(await status(), { state: "APPROVED", current: true });
    const after = await db.agentRun.findUniqueOrThrow({ where: { id: first.id } });
    assert.equal(after.status, "REVIEW");
    assert.equal(after.updatedAt.toISOString(), second.updatedAt);
    assert.equal(after.publication, null);
    assert.equal(await db.post.count({ where: { classId } }), 0);
    assert.equal(await notices(student), 0);
    await reviewer.request(unit + "/publish", "POST", { updatedAt: second.updatedAt }, 403);

    // Ending access keeps the decision and also removes the old comparison.
    await coTeacher.request(path, "POST", { action: "withdraw" });
    await coTeacher.request(path, "POST", { action: "withdraw" });
    await reviewer.request(path, "GET", undefined, 404);
    await reviewer.request(path, "POST", { ...comment, key: randomUUID() }, 404);
    assert.equal((await reviewer.request(secondPath)).review.previous, null);
    const kept = (await owner.request(path)).review;
    assert.equal(kept.state, "CHANGES_REQUESTED");
    assert.deepEqual(kept.events.map((e) => e.kind), ["REQUESTED", "COMMENTED", "CHANGES_REQUESTED", "ACCESS_ENDED"]);

    // A withdrawn request disappears for the reviewer; a new one may follow.
    const adminEmail = await emailOf(admin);
    const { id: adminId } = await ask(owner, adminEmail, 201, second.updatedAt);
    await admin.request("/reviews/" + adminId);
    await admin.request(unit, "GET", undefined, 403);
    await owner.request("/reviews/" + adminId, "POST", { action: "withdraw" });
    await admin.request("/reviews/" + adminId, "GET", undefined, 404);
    await admin.request("/reviews/" + adminId, "POST", decide("APPROVED"), 404);
    assert.equal((await admin.request("/reviews")).reviews.length, 0);
    const again = await ask(owner, adminEmail, 201, second.updatedAt);
    assert.notEqual(again.id, adminId);

    // Changes requested by mistake: ask again, and the newer outcome counts.
    await admin.request("/reviews/" + again.id, "POST", decide("CHANGES_REQUESTED", "Wrong unit, sorry."));
    assert.deepEqual(await status(), { state: "CHANGES_REQUESTED", current: true });
    await owner.request("/reviews/" + again.id, "POST", { action: "withdraw" });
    const corrected = await ask(owner, adminEmail, 201, second.updatedAt);
    assert.deepEqual(await status(), { state: "REQUESTED", current: true });

    // Deleting the builder's account may not erase the reviewer's words.
    const ownerEmail = await emailOf(owner);
    await db.classMembership.update({
      where: { classId_userId: { classId, userId: coTeacher.userId } }, data: { role: "OWNER" },
    });
    const refused = await owner.request("/me", "DELETE", { confirmEmail: ownerEmail }, 409);
    assert.match(refused.error, /have colleague review history.*Ask an admin to deactivate it instead\./);

    // Approves the corrected request, then expects "Colleague approved".
    await checkPages({ origin, owner, admin, student, classId, againId: corrected.id });

    // A co-teacher who is the reviewer is not offered, or allowed, a withdrawal.
    const { id: coId } = await ask(owner, await emailOf(coTeacher), 201, second.updatedAt);
    const canWithdraw = async (who) =>
      (await who.request(unit + "/reviews")).reviews.find((r) => r.id === coId).canWithdraw;
    assert.equal(await canWithdraw(owner), true);
    assert.equal(await canWithdraw(coTeacher), false);
    const own = await coTeacher.request("/reviews/" + coId, "POST", { action: "withdraw" }, 403);
    assert.equal(own.error, "You cannot end a review you were asked to do.");

    // The teacher's own review of the exact version is still the only release,
    // with or without an approval, and a stale version is still refused.
    await owner.request(unit + "/publish", "POST", { updatedAt: first.updatedAt }, 409);
    await owner.request(unit + "/publish", "POST", { updatedAt: second.updatedAt });
    assert.equal(await db.post.count({ where: { classId } }), 2);
    assert.equal((await owner.request(secondPath)).review.released, true);
    await ask(owner, adminEmail, 409, second.updatedAt);

    // A decision after release must not claim the unit is still hidden.
    await coTeacher.request("/reviews/" + coId, "POST", decide("APPROVED"));
    const late = await db.notification.findFirstOrThrow({
      where: { userId: owner.userId, link: "/reviews/" + coId, title: { startsWith: "Colleague approved" } },
    });
    assert.match(late.body, /Approval does not release anything/);
    assert.doesNotMatch(late.body, /hidden/);
  } finally {
    await db.class.deleteMany({ where: { id: classId } });
  }
  assert.equal(await db.colleagueReviewEvent.count({ where: { actorId: reviewer.userId } }), 0);
}

async function withBrowser(origin, run) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const as = async (who, path) => {
      await context.clearCookies();
      await context.addCookies([{ name: "next-auth.session-token", value: who.token, url: origin }]);
      await page.goto(origin + path);
    };
    const fits = async () =>
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "page scrolls sideways");
    await run({ page, as, fits });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

async function checkPages({ origin, owner, admin, student, classId, againId }) {
  await withBrowser(origin, async ({ page, as, fits }) => {
    await as(admin, "/reviews");
    await fits();
    await page.getByRole("link", { name: /Momentum unit/ }).click();
    await page.getByRole("heading", { name: "Momentum unit" }).waitFor();
    await page.getByText("Predict collisions").waitFor();
    assert.ok(await page.getByRole("button", { name: "Ask for changes" }).isDisabled());
    await fits();
    await page.getByLabel("Comment for the teacher").fill("Ready to use.");
    await page.getByRole("button", { name: "Approve this version" }).click();
    await page.getByText(/You approved this version/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Approve this version" }).count(), 0);

    for (const [name, width] of [["phone", 390], ["desktop", 1240]]) {
      await page.setViewportSize({ width, height: 844 });
      await as(owner, "/class/" + classId + "/classwork");
      await page.getByRole("button", { name: "Unit Builder" }).click();
      const row = page.getByRole("button", { name: /Momentum unit/ });
      await row.getByText("Colleague approved").waitFor();
      await row.getByText("Hidden draft").waitFor();
      await fits();
      await row.click();
      const panel = page.getByRole("region", { name: "Colleague review" });
      await panel.getByText("Colleague approved").first().waitFor();
      await panel.getByRole("button", { name: "Ask a colleague" }).click();
      await fits();
      // Approval does not tick the teacher's own box.
      await page.getByRole("button", { name: /Review & release/ }).click();
      assert.ok(await page.getByRole("button", { name: "Release now" }).isDisabled());
    }
    await as(owner, "/reviews/" + againId);
    await page.getByText("Ready to use.").waitFor();
    await as(student, "/reviews/" + againId);
    await page.getByText(/This review is not available/).waitFor();
    assert.equal(await page.getByText("Predict collisions").count(), 0);
  });
}
