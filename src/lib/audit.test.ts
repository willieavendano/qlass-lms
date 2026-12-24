import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  accountChange: { findMany: vi.fn() },
  dataExport: { create: vi.fn(), findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { describeAccountChange, listRecentActivity, recordDataExport } from "./audit";

beforeEach(() => vi.clearAllMocks());

describe("recordDataExport", () => {
  it("stores ids and the kind only", async () => {
    await recordDataExport("u1", "CLASS_GRADES", "c1");
    expect(db.dataExport.create).toHaveBeenCalledWith({
      data: { actorId: "u1", kind: "CLASS_GRADES", subjectId: "c1" },
    });
  });

  it("does not swallow a failed write", async () => {
    db.dataExport.create.mockRejectedValueOnce(new Error("down"));
    await expect(recordDataExport("u1", "ACCOUNT", "u1")).rejects.toThrow("down");
  });
});

describe("describeAccountChange", () => {
  const active = { systemRole: "TEACHER", suspended: false };
  it.each([
    [active, { ...active, suspended: true }, "Deactivated account"],
    [{ ...active, suspended: true }, active, "Reactivated account"],
    [active, { ...active, systemRole: "STUDENT" }, "Changed role from TEACHER to STUDENT"],
    [active, { systemRole: "STUDENT", suspended: true }, "Deactivated account; Changed role from TEACHER to STUDENT"],
    [active, { deleted: true }, "Deleted own account"],
    [active, active, "Saved without changes"],
  ])("%j → %j", (before, after, text) => {
    expect(describeAccountChange(before, after)).toBe(text);
  });
});

describe("listRecentActivity", () => {
  it("merges newest first, names accounts by email and classes by id", async () => {
    db.accountChange.findMany.mockResolvedValue([
      { id: "a", actorId: "admin", targetId: "gone", before: { suspended: false }, after: { suspended: true }, createdAt: new Date(1) },
    ]);
    db.dataExport.findMany.mockResolvedValue([
      { id: "b", actorId: "teacher", kind: "CLASS_GRADES", subjectId: "c1", createdAt: new Date(2) },
    ]);
    db.user.findMany.mockResolvedValue([
      { id: "admin", email: "admin@example.invalid" },
      { id: "teacher", email: "teacher@example.invalid" },
    ]);
    const entries = await listRecentActivity();
    expect(entries.map((e) => [e.actor, e.action, e.subject])).toEqual([
      ["teacher@example.invalid", "Downloaded class grades", "Class c1"],
      ["admin@example.invalid", "Deactivated account", "Removed account (gone)"],
    ]);
    // A class id is not an account and must not be looked up as one.
    expect(db.user.findMany.mock.calls[0][0].where.id.in).not.toContain("c1");
  });
});
