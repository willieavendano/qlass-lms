import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function checkCurriculum({ db, teacher, teach, learn, id, drafts, base, origin }) {
  const section = randomUUID();
  const ownerId = teacher.userId;
  await db.class.create({ data: {
    id: section, name: "Physics B", ownerId, joinCode: section,
    memberships: { create: { userId: ownerId, role: "OWNER" } },
  } });
  const preview = base + "/curriculum/preview";
  const confirm = base + "/curriculum/confirm";
  try {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(8000);
      await page.context().addCookies([{ name: "next-auth.session-token", value: teacher.token, url: origin }]);
      await page.goto(origin + "/class/" + id + "/classwork");
      await page.getByRole("link", { name: "Import curriculum" }).click();
      await page.getByRole("button", { name: "Load the sample", exact: true }).click();
      await page.getByRole("button", { name: "Preview placement" }).click();
      await page.getByRole("button", { name: "Save 2 hidden drafts" }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally {
      await browser.close();
    }
    const payload = {
      document: {
        format: "qlass.curriculum", version: 1, id: "physics", title: "Physics",
        units: [{ key: "energy", title: "Energy", startOffsetDays: 0, material: drafts.material,
          assignments: [{ ...drafts.assignments[0], dueOffsetDays: 1 }] }],
      },
      targets: [
        { classId: id, startDate: "2027-03-13", dueTime: "09:00" },
        { classId: section, startDate: "2027-03-12", dueTime: "09:00" },
      ],
      timeZone: "America/New_York",
    };
    await learn(preview, "POST", payload, 403);
    await teach(preview, "POST", { ...payload, targets: [{ classId: randomUUID() }] }, 403);
    const { plan } = await teach(preview, "POST", payload);
    assert.equal(plan.totals.create, 2);
    assert.equal(await db.curriculumImport.count({ where: { ownerId } }), 0);
    const commit = { ...payload, token: plan.token };
    const { result } = await teach(confirm, "POST", commit);
    await teach(confirm, "POST", commit, 409);
    assert.equal((await teach(preview, "POST", payload)).plan.totals.unchanged, 2);
    assert.equal(await db.curriculumPlacement.count({ where: { placedById: ownerId } }), 2);
    for (const target of result.targets) {
      assert.equal(target.status, "done");
      const path = "/classes/" + target.classId + "/agent/runs/" + target.units[0].runId;
      const { run } = await teach(path);
      assert.equal(run.status, "REVIEW");
      const expected = target.classId === id ? "2027-03-14T13:00:00.000Z" : "2027-03-13T14:00:00.000Z";
      assert.equal(run.drafts.assignments[0].dueDate, expected);
      if (target.classId === id) continue;
      assert.equal(await db.post.count({ where: { classId: section } }), 0);
      const saved = await teach(path, "PATCH", { updatedAt: run.updatedAt, drafts: run.drafts });
      const { createdPostIds } = await teach(path + "/publish", "POST", { updatedAt: saved.run.updatedAt });
      const post = await db.post.findUniqueOrThrow({ where: { id: createdPostIds[0] } });
      assert.equal(post.dueDate.toISOString(), expected);
      assert.equal(post.aiGenerated, false);
    }
    assert.equal((await teach(preview, "POST", payload)).plan.totals.released, 1);

    // Imports may create more than one page of units in a single section.
    await db.agentRun.createMany({ data: Array.from({ length: 21 }, (_, i) => ({
      userId: ownerId, classId: section, kind: "MANUAL_UNIT", status: "REVIEW",
      input: { topic: String(i) }, drafts,
    })) });
    const runs = "/classes/" + section + "/agent/runs";
    const first = await teach(runs);
    const next = await teach(runs + "?cursor=" + first.nextCursor);
    assert.equal(first.runs.length, 20);
    assert.equal(next.nextCursor, null);
    assert.equal(new Set([...first.runs, ...next.runs].map(r => r.id)).size, 22);
    await teach(base + "/agent/runs?cursor=" + first.nextCursor, "GET", undefined, 400);
  } finally {
    await db.curriculumPlacement.deleteMany({ where: { placedById: ownerId } });
    await db.curriculumImport.deleteMany({ where: { ownerId } });
    await db.class.delete({ where: { id: section } });
  }
}
