// A made-up course and a scripted source that stands in for Google.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { previewImport, startImport } from "@/lib/classroom-import";
import { DEFAULT_OPTIONS } from "@/lib/classroom-import-types";
import type { ClassroomSource, CourseSnapshot } from "@/lib/classroom-source";
import { prisma as db } from "@/lib/db";

assert.equal(process.env.QLASS_TEST_DATABASE, "1", "Use a disposable integration database");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));

export const tag = randomUUID();
export const SECRET = "ya29.secret-token";
export const email = (name: string) => `${name}-${tag}@example.invalid`;
export const googleError = (status: number) =>
  Object.assign(new Error(`Bearer ${SECRET}`), { response: { status }, config: { headers: { Authorization: SECRET } } });

export function course(name = "main"): CourseSnapshot {
  const id = `${tag}-${name}`;
  const link = { linkUrl: null, youtubeUrl: null, createdAt: null, extraLinks: 0 };
  const work = (n: number) => ({
    ...link, id: `${id}-w${n}`, title: `Lab ${n}`, description: "Measure.", topicId: `${id}-t`, points: 10,
    dueDate: "2027-01-05T14:00:00.000Z", files: [{ id: `${id}-f${n}`, name: `../../sheet ${n}.txt` }],
    submissions: [{
      id: `${id}-s${n}`, googleUserId: `${tag}-g1`, turnedIn: true, turnedInAt: "2027-01-04T10:00:00.000Z", grade: 9,
      files: [{ id: `${id}-sf${n}`, name: "Student Name essay.txt" }],
    }],
    submissionsError: null as string | null,
  });
  return {
    id, name: `Course ${name}`, section: null, description: null, selfGoogleId: null,
    topics: [{ id: `${id}-t`, name: "Motion" }],
    people: [
      { googleUserId: `${tag}-g1`, email: email("student"), name: "New Name", image: null, role: "STUDENT" },
      { googleUserId: `${tag}-g2`, email: email("colleague"), name: "New Name", image: null, role: "STUDENT" },
    ],
    work: [work(1), work(2)],
    announcements: [{ ...link, id: `${id}-a1`, text: "Welcome", files: [] }],
  };
}

/** A source whose failures the test switches on and off. */
export function scripted(snapshots: CourseSnapshot[]) {
  const failing = new Set<string>();
  const downloads: string[] = [];
  let gate: Promise<void> | null = null;
  const source: ClassroomSource = {
    async snapshot(courseId) {
      if (failing.has(courseId)) throw googleError(503);
      return structuredClone(snapshots.find((s) => s.id === courseId)!);
    },
    async download(file) {
      await gate;
      downloads.push(file.id);
      if (failing.has(file.id)) throw googleError(403);
      return { fileName: file.name, mimeType: "text/plain", buffer: Buffer.from("x") };
    },
  };
  return { source, failing, downloads, hold: (wait: Promise<void> | null) => { gate = wait; } };
}

export async function runImport(userId: string, source: ClassroomSource, ids: string[]) {
  const previews = await previewImport(userId, ids, DEFAULT_OPTIONS, source);
  const courses = previews.map((p) => ({ courseId: p.courseId, name: p.name || "Course", token: p.token ?? "0".repeat(64) }));
  return startImport(userId, courses, DEFAULT_OPTIONS, source);
}

/** Remove everything a test file created. */
export async function cleanUp() {
  await db.class.deleteMany({ where: { googleCourseId: { startsWith: tag } } });
  await db.user.deleteMany({ where: { email: { contains: tag } } });
  await db.$disconnect();
}
