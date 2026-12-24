import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUniqueOrThrow: vi.fn() },
  classMembership: { findMany: vi.fn(), findUnique: vi.fn() },
  class: { findUnique: vi.fn() },
  post: { findMany: vi.fn() },
  submission: { findMany: vi.fn() },
  comment: { findMany: vi.fn() },
  notification: { findMany: vi.fn() },
  dataExport: { create: vi.fn() },
  systemSettings: { findUnique: vi.fn(), upsert: vi.fn() },
}));
const getServerSession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("next-auth", async (orig) => ({
  ...(await orig<typeof import("next-auth")>()),
  getServerSession,
}));

import { PATCH as saveNotice } from "@/app/api/admin/privacy/route";
import { GET as exportGrades } from "@/app/api/classes/[id]/grades/export/route";
import { GET as exportMe } from "@/app/api/me/export/route";
import { getInstanceNotice, NOTICE_SELECT } from "@/lib/instance-notice";

const signIn = (systemRole: string | null) =>
  getServerSession.mockResolvedValue(systemRole && { user: { id: "u1", systemRole } });

beforeEach(() => {
  vi.resetAllMocks();
  for (const model of [db.classMembership, db.post, db.submission, db.comment, db.notification]) {
    model.findMany.mockResolvedValue([]);
  }
  db.user.findUniqueOrThrow.mockResolvedValue({ id: "u1", email: "u1@example.invalid" });
});

describe("GET /api/me/export", () => {
  const submission = (returnedAt: Date | null) => ({
    id: "s1", status: "GRADED", turnedInAt: null, textResponse: "my answer", linkUrl: null,
    assignment: { post: { title: "Lab", classId: "c1" } },
    grade: {
      returnedAt,
      returnedSnapshot: { points: 3, maxPoints: 4, feedback: "released" },
      // The select never asks for these; prove they would not pass anyway.
      points: 1, feedback: "draft feedback", privateComment: "teacher only",
    },
    attachments: [],
  });

  it("omits unreturned grades and teacher-only notes", async () => {
    signIn("STUDENT");
    db.submission.findMany.mockResolvedValue([submission(null)]);
    const text = await (await exportMe()).text();
    expect(JSON.parse(text).submissions[0]).toMatchObject({ textResponse: "my answer", grade: null });
    expect(text).not.toMatch(/released|draft feedback|teacher only|privateComment/);
    expect(db.submission.findMany.mock.calls[0][0]).toMatchObject({
      where: { studentId: "u1" },
      select: { grade: { select: { returnedAt: true, returnedSnapshot: true } } },
    });
    expect(db.submission.findMany.mock.calls[0][0].select.grade.select).not.toHaveProperty("privateComment");
  });

  it("includes only the released snapshot once returned", async () => {
    signIn("STUDENT");
    db.submission.findMany.mockResolvedValue([submission(new Date())]);
    const text = await (await exportMe()).text();
    expect(JSON.parse(text).submissions[0].grade).toEqual({ points: 3, maxPoints: 4, feedback: "released" });
    expect(text).not.toMatch(/draft feedback|teacher only/);
  });

  it("logs the export and is not cacheable", async () => {
    signIn("GUARDIAN");
    const res = await exportMe();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(db.dataExport.create).toHaveBeenCalledWith({
      data: { actorId: "u1", kind: "ACCOUNT", subjectId: "u1" },
    });
  });

  it("releases nothing when the log cannot be written", async () => {
    signIn("STUDENT");
    db.dataExport.create.mockRejectedValue(new Error("down"));
    await expect(exportMe()).rejects.toThrow("down");
  });

  it("401s signed-out and deactivated callers without logging", async () => {
    signIn(null);
    expect((await exportMe()).status).toBe(401);
    expect(db.dataExport.create).not.toHaveBeenCalled();
  });
});

describe("GET /api/classes/[id]/grades/export", () => {
  const run = () => exportGrades(new Request("http://test"), { params: { id: "c1" } });
  beforeEach(() => db.class.findUnique.mockResolvedValue({ id: "c1", name: "Physics" }));

  it.each(["STUDENT", "GUARDIAN"])("refuses a class %s and logs nothing", async (role) => {
    signIn(role);
    db.classMembership.findUnique.mockResolvedValue({ role });
    expect((await run()).status).toBe(403);
    expect(db.dataExport.create).not.toHaveBeenCalled();
  });

  it("refuses an admin who is not in the class", async () => {
    signIn("ADMIN");
    db.classMembership.findUnique.mockResolvedValue(null);
    expect((await run()).status).toBe(403);
    expect(db.dataExport.create).not.toHaveBeenCalled();
  });

  it("logs a teacher's download, and withholds it when logging fails", async () => {
    signIn("TEACHER");
    db.classMembership.findUnique.mockResolvedValue({ role: "TEACHER" });
    expect((await run()).status).toBe(200);
    expect(db.dataExport.create).toHaveBeenCalledWith({
      data: { actorId: "u1", kind: "CLASS_GRADES", subjectId: "c1" },
    });
    db.dataExport.create.mockRejectedValue(new Error("down"));
    await expect(run()).rejects.toThrow("down");
  });
});

describe("instance notice", () => {
  const patch = (body: unknown) =>
    saveNotice(new Request("http://test", { method: "PATCH", body: JSON.stringify(body) }));

  it("defaults to alpha with no contact and reads only public fields", async () => {
    db.systemSettings.findUnique.mockResolvedValue(null);
    expect(await getInstanceNotice()).toEqual({
      alphaMode: true, privacyContactName: null, privacyContactEmail: null,
    });
    expect(db.systemSettings.findUnique.mock.calls[0][0].select).toBe(NOTICE_SELECT);
    expect(Object.keys(NOTICE_SELECT).sort()).toEqual(["alphaMode", "privacyContactEmail", "privacyContactName"]);
  });

  it.each([[null, 401], ["STUDENT", 403], ["GUARDIAN", 403], ["TEACHER", 403]])(
    "refuses %s with %i",
    async (role, status) => {
      signIn(role as string | null);
      expect((await patch({ alphaMode: false })).status).toBe(status);
      expect(db.systemSettings.upsert).not.toHaveBeenCalled();
    }
  );

  it("rejects bad input and any other settings field", async () => {
    signIn("ADMIN");
    for (const body of [{}, { privacyContactEmail: "nope" }, { alphaMode: "no" }, { aiApiKeyEnc: "x" }]) {
      expect((await patch(body)).status).toBe(400);
    }
    expect(db.systemSettings.upsert).not.toHaveBeenCalled();
  });

  it("saves trimmed values, clears blanks and returns only public fields", async () => {
    signIn("ADMIN");
    expect((await patch({ privacyContactName: " Office ", privacyContactEmail: "" })).status).toBe(200);
    const args = db.systemSettings.upsert.mock.calls[0][0];
    expect(args.update).toEqual({ privacyContactName: "Office", privacyContactEmail: null });
    expect(args.select).toBe(NOTICE_SELECT);
  });
});
