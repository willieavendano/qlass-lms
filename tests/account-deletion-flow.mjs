import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Deleting an account must never destroy work that belongs to someone else.
export async function checkAccountDeletion({ db, actor }) {
  const owner = await actor("TEACHER");
  const student = await actor("STUDENT");
  const classmate = await actor("STUDENT");
  const assignedWork = await actor("TEACHER");
  const discussed = await actor("TEACHER");
  const sharedFiles = await actor("TEACHER");
  const harmless = await actor("TEACHER");
  const classId = randomUUID();
  await db.class.create({ data: {
    id: classId, joinCode: classId, ownerId: owner.userId, name: "Team-taught",
    memberships: { create: [
      { userId: owner.userId, role: "OWNER" },
      ...[assignedWork, discussed, sharedFiles, harmless].map((t) => ({ userId: t.userId, role: "TEACHER" })),
      ...[student, classmate].map((s) => ({ userId: s.userId, role: "STUDENT" })),
    ] },
  } });

  try {
    const remove = async (who, expected) => {
      const { email } = await db.user.findUniqueOrThrow({ where: { id: who.userId } });
      return who.request("/me", "DELETE", { confirmEmail: email }, expected);
    };
    const assign = async (who, title) =>
      (await who.request("/assignments", "POST", { classId, title, points: 10, publish: true }, 201)).post;
    const comment = (who, postId, parentId) =>
      db.comment.create({ data: { postId, authorId: who.userId, parentId, content: "Comment" } });
    const file = (who, target) =>
      db.attachment.create({ data: {
        uploaderId: who.userId, fileName: "lab.txt", mimeType: "text/plain", size: 1, storageKey: randomUUID(), ...target,
      } });

    const lab = await assign(assignedWork, "Lab");
    const { submission } = await student.request("/assignments/" + lab.id + "/submit", "POST", { textResponse: "My work" });
    const notes = await assign(discussed, "Notes");
    const question = await comment(student, notes.id);
    const handout = await assign(sharedFiles, "Handout");
    const shared = await file(owner, { postId: handout.id });

    // Try every case before asserting, so one failure can't hide another.
    const refused = {};
    for (const [name, who] of Object.entries({ assignedWork, discussed, sharedFiles })) {
      refused[name] = await remove(who, 409).then((r) => r.error, (e) => e.message);
    }
    const kept = {
      submission: await db.submission.count({ where: { id: submission.id } }),
      comment: await db.comment.count({ where: { id: question.id } }),
      attachment: await db.attachment.count({ where: { id: shared.id } }),
      accounts: await db.user.count({ where: { id: { in: [assignedWork, discussed, sharedFiles].map((t) => t.userId) } } }),
    };
    assert.deepEqual(kept, { submission: 1, comment: 1, attachment: 1, accounts: 3 }, JSON.stringify(refused));
    for (const error of Object.values(refused)) assert.match(error, /posts you wrote/i);

    // Posts that hold nobody else's work do not block their author.
    const draft = await assign(harmless, "Draft");
    await comment(harmless, draft.id);
    await file(harmless, { postId: draft.id });
    await remove(harmless, 200);
    assert.equal(await db.post.count({ where: { id: draft.id } }), 0);
    assert.equal(await db.class.count({ where: { id: classId } }), 1);

    // A student can still leave, and replies to their comments survive.
    const reply = await comment(classmate, notes.id, question.id);
    await remove(student, 200);
    assert.equal(await db.submission.count({ where: { id: submission.id } }), 0);
    assert.equal((await db.comment.findUniqueOrThrow({ where: { id: reply.id } })).parentId, null);
  } finally {
    await db.class.deleteMany({ where: { id: classId } });
  }
}
