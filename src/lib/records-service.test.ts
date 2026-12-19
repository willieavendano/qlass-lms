import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const db = vi.hoisted(() => {
  const model = () => ({
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  });
  const client: Record<string, unknown> = {
    person: model(),
    studentRecord: model(),
    staffRecord: model(),
    recordStatusChange: model(),
    recordAuditEvent: model(),
    user: model(),
  };
  client.$transaction = vi.fn((fn: (tx: unknown) => unknown) => fn(client));
  return client as Record<string, ReturnType<typeof model>> & { $transaction: ReturnType<typeof vi.fn> };
});
vi.mock("@/lib/db", () => ({ prisma: db }));

import {
  RecordError,
  buildListWhere,
  changeStatus,
  createPerson,
  getPerson,
  recordErrorResponse,
  updatePerson,
} from "@/lib/records-service";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const TODAY = "2026-12-19";

beforeEach(() => {
  vi.clearAllMocks();
  db.person.create.mockResolvedValue({ id: "p1" });
  db.studentRecord.create.mockImplementation(({ data }) => Promise.resolve({ id: "s1", ...data }));
  db.staffRecord.create.mockImplementation(({ data }) => Promise.resolve({ id: "e1", ...data }));
});

describe("createPerson", () => {
  it("creates a dual student/staff person with initial dated history and an audit event", async () => {
    const res = await createPerson(
      "admin",
      {
        givenName: "Alex",
        familyName: "Rivera",
        phone: "555-0100",
        student: { studentNumber: "S-1", enrolledOn: "2026-08-20" },
        staff: { jobTitle: "Aide" },
      },
      TODAY
    );
    expect(res).toEqual({ id: "p1" });
    expect(db.studentRecord.create.mock.calls[0][0].data).toMatchObject({
      studentNumber: "S-1",
      status: "ACTIVE",
      statusEffectiveOn: d("2026-08-20"),
    });
    const staff = db.staffRecord.create.mock.calls[0][0].data;
    expect(staff.employeeNumber).toMatch(/^E-[0-9A-Z]{8}$/);
    expect(staff.hiredOn).toEqual(d(TODAY));
    expect(db.recordStatusChange.create).toHaveBeenCalledTimes(2);
    const audit = db.recordAuditEvent.create.mock.calls[0][0].data;
    expect(audit.action).toBe("CREATE");
    expect(JSON.stringify(audit.changes)).not.toContain("555-0100");
    expect(audit.changes).toContainEqual({ field: "phone", redacted: true });
  });

  it("links an account by email and rejects an unknown email", async () => {
    db.user.findUnique.mockResolvedValueOnce({ id: "u9" });
    await createPerson("admin", { givenName: "A", familyName: "B", accountEmail: "a@x.test", staff: {} }, TODAY);
    expect(db.person.create.mock.calls[0][0].data.userId).toBe("u9");

    db.user.findUnique.mockResolvedValueOnce(null);
    await expect(
      createPerson("admin", { givenName: "A", familyName: "B", accountEmail: "no@x.test", staff: {} }, TODAY)
    ).rejects.toMatchObject({ status: 400 });
  });

  it("maps a duplicate external ID to 409", async () => {
    db.studentRecord.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("dup", {
        code: "P2002",
        clientVersion: "test",
        meta: { target: ["studentNumber"] },
      })
    );
    await expect(
      createPerson("admin", { givenName: "A", familyName: "B", student: { studentNumber: "S-1" } }, TODAY)
    ).rejects.toMatchObject({ status: 409, message: "That student ID is already in use" });
  });
});

const existing = {
  id: "p1",
  givenName: "Alex",
  familyName: "Rivera",
  preferredName: null,
  dateOfBirth: null,
  email: null,
  phone: null,
  notes: null,
  userId: null,
  student: { id: "s1", gradeLevel: "9", enrolledOn: d("2026-08-20"), status: "ACTIVE", statusEffectiveOn: d("2026-08-20") },
  staff: null,
};

describe("updatePerson", () => {
  it("updates only changed fields and audits them", async () => {
    db.person.findUnique.mockResolvedValue(existing);
    const res = await updatePerson("admin", "p1", { givenName: "Alex", notes: "secret", student: { gradeLevel: "10" } }, TODAY);
    expect(res).toEqual({ id: "p1", changed: 2 });
    const audit = db.recordAuditEvent.create.mock.calls[0][0].data;
    expect(audit.changes).toEqual([
      { field: "notes", redacted: true },
      { field: "student.gradeLevel", before: "9", after: "10" },
    ]);
  });

  it("writes no audit event when nothing changed", async () => {
    db.person.findUnique.mockResolvedValue(existing);
    const res = await updatePerson("admin", "p1", { givenName: "Alex" }, TODAY);
    expect(res).toEqual({ id: "p1", changed: 0 });
    expect(db.person.update).not.toHaveBeenCalled();
    expect(db.recordAuditEvent.create).not.toHaveBeenCalled();
  });

  it("adds a staff role to a student (dual record) but not a second student role", async () => {
    db.person.findUnique.mockResolvedValue(existing);
    await updatePerson("admin", "p1", { addStaff: { employeeNumber: "E-7" } }, TODAY);
    expect(db.staffRecord.create).toHaveBeenCalled();
    await expect(updatePerson("admin", "p1", { addStudent: {} }, TODAY)).rejects.toMatchObject({ status: 409 });
  });

  it("404s for a missing person and 400s when editing a role they lack", async () => {
    db.person.findUnique.mockResolvedValueOnce(null);
    await expect(updatePerson("admin", "nope", { givenName: "X" }, TODAY)).rejects.toMatchObject({ status: 404 });
    db.person.findUnique.mockResolvedValueOnce(existing);
    await expect(updatePerson("admin", "p1", { staff: { jobTitle: "X" } }, TODAY)).rejects.toMatchObject({ status: 400 });
  });
});

describe("changeStatus", () => {
  const student = { id: "s1", status: "ACTIVE", statusEffectiveOn: d("2026-08-20") };

  it("deactivates with a dated history entry, guarded on the read status", async () => {
    db.studentRecord.findUnique.mockResolvedValue(student);
    db.studentRecord.updateMany.mockResolvedValue({ count: 1 });
    await changeStatus("admin", "p1", { kind: "STUDENT", status: "WITHDRAWN", effectiveOn: "2026-12-01", reason: "Moved" }, TODAY);
    expect(db.studentRecord.updateMany).toHaveBeenCalledWith({
      where: { id: "s1", status: "ACTIVE" },
      data: { status: "WITHDRAWN", statusEffectiveOn: d("2026-12-01") },
    });
    expect(db.recordStatusChange.create.mock.calls[0][0].data).toMatchObject({
      recordKind: "STUDENT",
      fromStatus: "ACTIVE",
      toStatus: "WITHDRAWN",
      effectiveOn: d("2026-12-01"),
      reason: "Moved",
      actorId: "admin",
    });
    expect(db.recordAuditEvent.create.mock.calls[0][0].data.action).toBe("STATUS");
  });

  it("rejects a backdated change and a lost race", async () => {
    db.studentRecord.findUnique.mockResolvedValue(student);
    await expect(
      changeStatus("admin", "p1", { kind: "STUDENT", status: "INACTIVE", effectiveOn: "2026-01-01" }, TODAY)
    ).rejects.toMatchObject({ status: 400 });
    db.studentRecord.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      changeStatus("admin", "p1", { kind: "STUDENT", status: "INACTIVE", effectiveOn: "2026-12-01" }, TODAY)
    ).rejects.toMatchObject({ status: 409 });
    expect(db.recordStatusChange.create).not.toHaveBeenCalled();
  });

  it("404s when the person has no record of that kind", async () => {
    db.staffRecord.findUnique.mockResolvedValue(null);
    await expect(
      changeStatus("admin", "p1", { kind: "STAFF", status: "ON_LEAVE", effectiveOn: "2026-12-01" }, TODAY)
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("getPerson", () => {
  it("returns detail, history and audit with actor names", async () => {
    db.person.findUnique.mockResolvedValue({ ...existing, createdAt: d("2026-08-01"), updatedAt: d("2026-08-01") });
    db.recordStatusChange.findMany.mockResolvedValue([
      { id: "h1", recordKind: "STUDENT", fromStatus: null, toStatus: "ACTIVE", effectiveOn: d("2026-08-20"), reason: "Enrolled", actorId: "admin", createdAt: d("2026-08-01") },
    ]);
    db.recordAuditEvent.findMany.mockResolvedValue([
      { id: "a1", action: "CREATE", changes: [], actorId: "gone", createdAt: d("2026-08-01") },
    ]);
    db.user.findMany.mockResolvedValue([{ id: "admin", name: "Admin One", email: "admin@x.test" }]);
    const res = await getPerson("p1");
    expect(res.person.student?.enrolledOn).toBe("2026-08-20");
    expect(res.statusHistory[0]).toMatchObject({ actor: "Admin One", effectiveOn: "2026-08-20" });
    expect(res.audit[0].actor).toBe("Removed account");
  });

  it("404s for a missing person", async () => {
    db.person.findUnique.mockResolvedValue(null);
    await expect(getPerson("x")).rejects.toBeInstanceOf(RecordError);
  });
});

describe("buildListWhere", () => {
  it("filters current people across both roles by default", () => {
    expect(buildListWhere({ kind: "all", state: "current" })).toEqual({
      AND: [
        {
          OR: [
            { student: { is: { status: { in: ["ACTIVE"] } } } },
            { staff: { is: { status: { in: ["ACTIVE", "ON_LEAVE"] } } } },
          ],
        },
      ],
    });
  });
  it("adds a per-term name/ID search", () => {
    const w = buildListWhere({ kind: "student", state: "all", q: "riv s-1" });
    expect(w.AND).toHaveLength(3);
    expect(JSON.stringify(w)).toContain('"studentNumber":{"contains":"S-1"}');
  });
});

describe("recordErrorResponse", () => {
  it("returns the status and message, rethrowing other errors", async () => {
    const res = recordErrorResponse(new RecordError(409, "Taken"));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Taken" });
    expect(() => recordErrorResponse(new Error("boom"))).toThrow("boom");
  });
});
