import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function checkRecords({ db, admin, teach, learn, origin, student }) {
  const request = admin.request;
  const path = "/admin/records";
  const key = randomUUID().slice(0, 8);
  const person = {
    givenName: "Synthetic", familyName: "Sample", email: key + "@example.invalid",
    student: { studentNumber: "s-" + key, gradeLevel: "11", enrolledOn: "2025-09-01" },
    staff: { employeeNumber: "e-" + key, jobTitle: "Tutor", hiredOn: "2025-10-01" },
  };
  await teach(path, "POST", person, 403);
  await learn(path, "GET", undefined, 403);
  const { id } = await request(path, "POST", person, 201);
  const detail = path + "/" + id;
  const where = { personId: id };
  try {
    await learn(detail, "GET", undefined, 403);
    await teach(detail, "PATCH", { givenName: "Changed" }, 403);
    await request(path, "POST", person, 409);
    await request(path, "POST", { ...person, student: { enrolledOn: "2999-01-01" } }, 400);
    await request(detail, "PATCH", { staff: { hiredOn: "2999-01-01" } }, 400);
    const directory = await request(path + "?q=s-" + key);
    assert.equal(directory.people[0].id, id);
    assert.equal(directory.people[0].email, undefined);
    await request(detail, "PATCH", { notes: "private note", staff: { department: "Science" } });
    await request(detail + "/status", "POST", {
      kind: "STUDENT", status: "GRADUATED", effectiveOn: "2026-05-01",
    });
    const { person: saved, statusHistory, audit } = await request(detail);
    assert.equal(saved.student.status, "GRADUATED");
    assert.equal(saved.staff.status, "ACTIVE");
    assert.equal((await request(path + "?q=s-" + key + "&kind=student&state=former")).people.length, 1);
    assert.equal((await request(path + "?q=s-" + key + "&state=former")).people.length, 0);
    assert.equal(saved.notes, "private note");
    assert.equal(statusHistory.length, 3);
    assert.ok(audit.length >= 3);
    assert.doesNotMatch(JSON.stringify(audit), /private note/);
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(7000);
      const login = async (user) => {
        await page.context().clearCookies();
        await page.context().addCookies([{ name: "next-auth.session-token", value: user.token, url: origin }]);
      };
      await login(admin);
      await page.goto(origin + path);
      await page.getByLabel("Search by name or ID").fill("s-" + key);
      await page.getByRole("link", { name: /Synthetic/ }).click();
      await page.getByRole("heading", { name: "Audit trail" }).waitFor();
      await login(student);
      await page.goto(origin + detail);
      await page.waitForURL(origin + "/dashboard");
      assert.doesNotMatch(await page.content(), /private note/);
    } finally {
      await browser.close();
    }
  } finally {
    await db.recordStatusChange.deleteMany({ where });
    await db.recordAuditEvent.deleteMany({ where });
    await db.studentRecord.deleteMany({ where });
    await db.staffRecord.deleteMany({ where });
    await db.person.delete({ where: { id } });
  }
}
