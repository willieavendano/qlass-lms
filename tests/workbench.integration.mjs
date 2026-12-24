// Run the built Next application against a disposable loopback database.
// Never start a server, write data or mint synthetic sessions against a live URL.
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkAccountDeletion } from "./account-deletion-flow.mjs";
import { checkClassroomImport } from "./classroom-import-flow.mjs";
import { checkCurriculum } from "./curriculum-flow.mjs";
import { checkExport } from "./export-flow.mjs";
import { checkRecords } from "./records-flow.mjs";
import { checkWorker, mockProvider } from "./worker-flow.mjs";
import { checkTeacherFlow } from "./teacher-flow.mjs";
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { PrismaClient } from "@prisma/client";
import { encode } from "next-auth/jwt";

test("teacher review → private save → release → submission → returned grade", { timeout: 120000 }, async (t) => {
  assert.equal(process.env.QLASS_TEST_DATABASE, "1", "Use a disposable integration database");
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/qlass_test");
  assert.ok(!url.search || url.search === "?schema=public");
  await cp(".next/static", ".next/standalone/.next/static", { recursive: true });
  const uploadDir = await mkdtemp(join(tmpdir(), "qlass-fixtures-"));
  const db = new PrismaClient();
  const id = randomUUID();
  const secret = randomUUID();
  const origin = "http://127.0.0.1:34817";
  const provider = await mockProvider();
  t.after(provider.stop);
  const server = spawn(process.execPath, [".next/standalone/server.js"], {
    env: {
      ...provider.env,
      PATH: process.env.PATH, NODE_ENV: "production", HOSTNAME: "127.0.0.1",
      PORT: "34817", NEXTAUTH_URL: origin, NEXTAUTH_SECRET: secret,
      DATABASE_URL: url.href, DIRECT_URL: url.href, STORAGE_PROVIDER: "local", UPLOAD_DIR: uploadDir,
      CLASSROOM_DEMO_MODE: "true",
    },
    stdio: "inherit",
  });
  const userIds = [];
  t.after(async () => {
    server.kill();
    await rm(uploadDir, { recursive: true, force: true });
    await db.class.deleteMany({ where: { id } });
    await db.accountChange.deleteMany({ where: { actorId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });
  for (let i = 0; i < 100; i++) {
    assert.equal(server.exitCode, null, "Next server exited");
    if (await fetch(origin + "/api/ready").then(r => r.ok).catch(() => false)) break;
    await delay(100);
  }
  // Pass a user to act as someone who already exists, such as an imported student.
  async function actor(role, existing) {
    const email = existing?.email ?? randomUUID() + "@example.invalid";
    const user = existing ?? await db.user.create({ data: { email, systemRole: role, emailDigest: "OFF" } });
    if (!existing) userIds.push(user.id);
    const token = await encode({ secret, token: { email, id: user.id, sub: user.id, systemRole: role } });
    const request = async (path, method = "GET", data, expected = 200) => {
      const res = await fetch(origin + "/api" + path, {
        method, redirect: "manual",
        headers: { cookie: "next-auth.session-token=" + token, "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = await res.text();
      assert.equal(res.status, expected, method + " " + path + " returned " + res.status + " " + body.slice(0, 150));
      return res.headers.get("content-type")?.includes("json") ? JSON.parse(body) : body;
    };
    return { userId: user.id, request, token };
  }
  const teacher = await actor("TEACHER");
  const student = await actor("STUDENT");
  const guardian = await actor("GUARDIAN");
  const other = await actor("TEACHER");
  const admin = await actor("ADMIN");
  const teach = teacher.request;
  const learn = student.request;
  await db.class.create({ data: {
    id, joinCode: id, ownerId: teacher.userId, name: "Physics",
    memberships: { create: [
      { userId: teacher.userId, role: "OWNER" },
      { userId: student.userId, role: "STUDENT" },
      { userId: guardian.userId, role: "GUARDIAN" },
    ] },
  } });
  const base = "/classes/" + id;
  const builds = base + "/agent/runs";
  const notices = (type) => db.notification.count({ where: { userId: student.userId, type } });
  await learn("/classes", "POST", { name: "Test" }, 403);
  assert.equal((await learn(base)).class.joinCode, undefined);
  assert.equal((await learn("/classes")).classes[0].joinCode, undefined);
  assert.ok((await learn(base + "/members")).members.every(m => !m.user.email));
  await learn(builds, "GET", undefined, 403);
  await other.request(builds, "GET", undefined, 403);
  const hidden = await teach("/assignments", "POST", { classId: id, title: "Hidden", publish: false }, 201);
  const hiddenPath = "/assignments/" + hidden.post.id;
  await learn(hiddenPath, "GET", undefined, 404);
  await learn(hiddenPath + "/submit", "POST", {}, 403);
  assert.equal((await learn(base + "/classwork")).posts.length, 0);
  const drafts = {
    assignments: [{ title: "Track lab", instructions: "Plot energy.", points: 4, questions: ["What changed?"] }],
    material: { title: "Energy", body: "Include units." },
  };
  const original = (await teach(builds, "POST", { drafts }, 201)).run;
  const path = builds + "/" + original.id;
  const edit = { updatedAt: original.updatedAt, drafts };
  drafts.material.body = "Label both axes.";
  const saved = (await teach(path, "PATCH", edit)).run;
  await teach(path, "PATCH", edit, 409);
  await teach(path + "/publish", "POST", { updatedAt: original.updatedAt }, 409);
  await teach(path + "/publish", "POST", edit, 400);
  assert.equal(await notices("ASSIGNMENT_DUE"), 0);
  assert.equal(await db.unitRevision.count({ where: { runId: original.id } }), 2);
  const publish = () => teach(path + "/publish", "POST", { updatedAt: saved.updatedAt });
  const [first, retry] = await Promise.all([publish(), publish()]);
  assert.deepEqual(first.createdPostIds, retry.createdPostIds);
  assert.equal(first.createdPostIds.length, 2);
  const work = (await learn(base + "/classwork")).posts;
  assert.equal(work.length, 2);
  assert.equal(work.find(p => p.type === "MATERIAL").content, drafts.material.body);
  assert.equal(await notices("ASSIGNMENT_DUE"), 1);
  const item = "/assignments/" + first.createdPostIds[0];
  await guardian.request(item + "/submit", "POST", {}, 403);
  const file = await learn("/uploads/sign", "POST", { fileName: "lab.txt", mimeType: "text/plain", size: 3 });
  const upload = file.uploadUrl.slice("/api".length);
  await learn(upload, "PUT", "x");
  await other.request(upload, "GET", undefined, 403);
  const { submission } = await learn(item + "/submit", "POST", { textResponse: "Lab", attachmentIds: [file.attachment.id] });
  assert.equal(submission.attachments.length, 1);
  assert.equal(await teach(upload), JSON.stringify("x"));
  await guardian.request(upload, "GET", undefined, 403);
  await learn(upload, "PUT", "y", 403);
  const score = (data, status) => teach("/grades/" + submission.id, "PATCH", data, status);
  const visible = async () => (await learn(item)).post.assignment.submissions[0].grade;
  await score({ points: 5 }, 400);
  await score({ points: 3, feedback: "Good", privateComment: "staff only" });
  assert.equal(await visible(), null);
  assert.doesNotMatch(await teach(base + "/grades/export"), /75\.0%/);
  assert.equal(await notices("GRADE_POSTED"), 0);
  await learn(item + "/submit", "POST", {}, 409);
  await learn(item + "/submit", "DELETE", undefined, 400);
  await Promise.all([score({ returnToStudent: true }), score({ returnToStudent: true })]);
  assert.equal(await notices("GRADE_POSTED"), 1);
  assert.deepEqual(await visible(), { points: 3, maxPoints: 4, feedback: "Good" });
  assert.match(await teach(base + "/grades/export"), /75\.0%/);
  await score({ points: 4, feedback: "private revision" });
  assert.equal((await visible()).points, 3);
  assert.match(await teach(base + "/grades/export"), /75\.0%/);
  assert.doesNotMatch(JSON.stringify(await learn("/me/export")), /staff only|private revision/);
  await score({ returnToStudent: true });
  assert.equal((await visible()).points, 4);
  assert.equal(await notices("GRADE_POSTED"), 2);
  await checkTeacherFlow(origin, id, teacher.token, student.token);
  await checkWorker({ db, teach, learn, builds, provider, url });
  await checkCurriculum({ db, teacher, teach, learn, id, drafts, base, origin });
  await checkExport({ teach, learn, builds, uploadDir, drafts });
  await checkRecords({ db, admin, teach, learn, origin, student });
  await checkAccountDeletion({ db, actor });
  await checkClassroomImport({ db, actor, admin, learn, guardian, origin, uploadDir, url });
  const release = { updatedAt: hidden.post.updatedAt, publish: true };
  await learn(hiddenPath, "PATCH", release, 403);
  await teach(hiddenPath, "PATCH", release);
  await teach(hiddenPath, "PATCH", release, 409);
  assert.equal((await learn(hiddenPath)).post.status, "PUBLISHED");
  await admin.request("/admin/users/" + other.userId, "PATCH", { systemRole: "STUDENT" });
  await other.request("/classes", "POST", { name: "Test" }, 403);
  await admin.request("/admin/users/" + other.userId, "PATCH", { suspended: true });
  assert.equal(await db.accountChange.count({ where: { actorId: admin.userId } }), 2);
  await other.request("/classes", "GET", undefined, 401);
});
