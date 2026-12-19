import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A small in-memory stand-in for the handful of Prisma calls placement makes.
 * It enforces the two unique keys the real tables have, and exposes every
 * model so tests can assert that nothing else was touched.
 */
const db = vi.hoisted(() => {
  type Row = Record<string, any>;
  const state = {
    memberships: [] as Row[],
    runs: [] as Row[],
    revisions: [] as Row[],
    imports: [] as Row[],
    placements: [] as Row[],
    seq: 0,
    failTransaction: null as null | (() => void),
  };
  const id = (prefix: string) => `${prefix}${++state.seq}`;
  const uniqueError = () => Object.assign(new Error("unique"), { code: "P2002", __unique: true });
  const forbidden = () => {
    throw new Error("placement must not touch this model");
  };
  const untouchable = { create: vi.fn(forbidden), createMany: vi.fn(forbidden), update: vi.fn(forbidden) };

  const prisma: Row = {
    classMembership: {
      findMany: vi.fn(async ({ where }: Row) =>
        state.memberships
          .filter(
            (m) =>
              m.userId === where.userId &&
              where.role.in.includes(m.role) &&
              !m.class.archived &&
              (!where.classId || where.classId.in.includes(m.class.id))
          )
          .map((m) => ({ class: m.class }))
      ),
    },
    class: {
      findUnique: vi.fn(async ({ where }: Row) => state.memberships.find((m) => m.class.id === where.id)?.class ?? null),
    },
    agentRun: {
      findMany: vi.fn(async ({ where }: Row) =>
        state.runs.filter(
          (r) =>
            (!where.id || where.id.in.includes(r.id)) &&
            (!where.classId || r.classId === where.classId) &&
            (!where.status || where.status.in.includes(r.status))
        )
      ),
      create: vi.fn(async ({ data }: Row) => {
        const { revisions, ...rest } = data;
        const run = { id: id("run"), ...rest };
        state.runs.push(run);
        state.revisions.push({ runId: run.id, ...revisions.create });
        return run;
      }),
      updateMany: vi.fn(async ({ where, data }: Row) => {
        const run = state.runs.find(
          (r) =>
            r.id === where.id &&
            r.classId === where.classId &&
            r.status === where.status &&
            r.updatedAt.getTime() === where.updatedAt.getTime()
        );
        if (!run) return { count: 0 };
        Object.assign(run, data);
        return { count: 1 };
      }),
    },
    unitRevision: {
      create: vi.fn(async ({ data }: Row) => {
        state.revisions.push(data);
        return data;
      }),
    },
    curriculumImport: {
      upsert: vi.fn(async ({ where, create }: Row) => {
        const key = where.ownerId_contentHash;
        const found = state.imports.find((i) => i.ownerId === key.ownerId && i.contentHash === key.contentHash);
        if (found) return found;
        const row: Row = { id: id("imp"), createdAt: new Date(), ...create };
        state.imports.push(row!);
        return row;
      }),
      findMany: vi.fn(async ({ where }: Row) => state.imports.filter((i) => i.ownerId === where.ownerId)),
      findFirst: vi.fn(async ({ where }: Row) =>
        state.imports.find((i) => i.id === where.id && i.ownerId === where.ownerId) ?? null
      ),
    },
    curriculumPlacement: {
      findMany: vi.fn(async ({ where }: Row) =>
        state.placements.filter((p) => where.classId.in.includes(p.classId) && p.curriculumKey === where.curriculumKey)
      ),
      create: vi.fn(async ({ data }: Row) => {
        if (
          state.placements.some(
            (p) => p.classId === data.classId && p.curriculumKey === data.curriculumKey && p.unitKey === data.unitKey
          )
        ) {
          throw uniqueError();
        }
        const row = { id: id("pl"), ...data };
        state.placements.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: Row) => {
        const row = state.placements.find((p) => p.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
    },
    post: untouchable,
    notification: untouchable,
    grade: untouchable,
    assignmentCategory: untouchable,
    // All-or-nothing, like the real thing: restore the snapshot on failure.
    $transaction: vi.fn(async (fn: (tx: Row) => Promise<unknown>) => {
      const snapshot = {
        runs: state.runs.map((r) => ({ ...r })),
        revisions: [...state.revisions],
        placements: state.placements.map((p) => ({ ...p })),
      };
      try {
        state.failTransaction?.();
        return await fn(prisma);
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      }
    }),
  };
  return { state, prisma, untouchable };
});

vi.mock("@/lib/db", () => ({ prisma: db.prisma }));
vi.mock("@prisma/client", () => {
  class PrismaClientKnownRequestError extends Error {
    code = "";
    static [Symbol.hasInstance](value: unknown) {
      return Boolean(value && typeof value === "object" && "__unique" in value);
    }
  }
  return {
    ClassRole: { OWNER: "OWNER", TEACHER: "TEACHER", STUDENT: "STUDENT", GUARDIAN: "GUARDIAN" },
    Prisma: { DbNull: null, PrismaClientKnownRequestError },
  };
});

import { SAMPLE_CURRICULUM, savedUnitsCurriculumId } from "./curriculum";
import {
  CurriculumRequestError,
  confirmPlacement,
  listTargetClasses,
  loadImportDocument,
  loadSavedUnitsDocument,
  previewPlacement,
  stableStringify,
} from "./curriculum-placement";

const TEACHER = "teacher-1";
const NY = "America/New_York";
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

function enrol(userId: string, classId: string, role = "TEACHER", archived = false) {
  db.state.memberships.push({
    userId,
    role,
    class: { id: classId, name: `Physics ${classId}`, section: classId.toUpperCase(), archived },
  });
}

function request(targets: object[], document: unknown = SAMPLE_CURRICULUM) {
  return { document: clone(document), timeZone: NY, targets };
}

async function place(body: object, userId = TEACHER) {
  const plan = await previewPlacement(userId, body);
  return confirmPlacement(userId, body, plan.token);
}

beforeEach(() => {
  Object.assign(db.state, {
    memberships: [], runs: [], revisions: [], imports: [], placements: [], seq: 0, failTransaction: null,
  });
  vi.clearAllMocks();
  enrol(TEACHER, "p1", "OWNER");
  enrol(TEACHER, "p2");
});

describe("stableStringify", () => {
  it("ignores key order and undefined values", () => {
    expect(stableStringify({ b: 1, a: [{ d: 2, c: undefined }] })).toBe(stableStringify({ a: [{ d: 2 }], b: 1 }));
  });
});

describe("authorization", () => {
  it("lists only active classes the user teaches", async () => {
    enrol(TEACHER, "s1", "STUDENT");
    enrol(TEACHER, "old", "OWNER", true);
    enrol("someone-else", "x1", "OWNER");
    expect((await listTargetClasses(TEACHER)).map((c) => c.id)).toEqual(["p1", "p2"]);
  });

  it.each([
    ["a class where the user is a student", "s1"],
    ["an archived class", "old"],
    ["another teacher's class", "x1"],
    ["a class that does not exist", "ghost"],
  ])("refuses %s, for preview and confirm alike", async (_label, classId) => {
    enrol(TEACHER, "s1", "STUDENT");
    enrol(TEACHER, "old", "OWNER", true);
    enrol("someone-else", "x1", "OWNER");
    const body = request([{ classId: "p1" }, { classId }]);
    await expect(previewPlacement(TEACHER, body)).rejects.toMatchObject({ status: 403 });
    await expect(confirmPlacement(TEACHER, body, "0".repeat(64))).rejects.toMatchObject({ status: 403 });
    expect(db.state.runs).toHaveLength(0);
  });
});

describe("preview", () => {
  it("plans without writing anything", async () => {
    const plan = await previewPlacement(TEACHER, request([{ classId: "p1", startDate: "2027-01-04" }, { classId: "p2" }]));
    expect(plan.totals.create).toBe(4);
    expect(plan.curriculum).toMatchObject({ id: "sample-motion", unitCount: 2, assignmentCount: 3 });
    expect(plan.targets[0].units[0].due[0].dueDate).toBe("2027-01-08T04:59:00.000Z");
    expect(plan.targets[1].units[0].warnings).toHaveLength(1);
    expect(db.state.runs).toHaveLength(0);
    expect(db.state.imports).toHaveLength(0);
    expect(db.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an invalid file, and overrides for unknown units, with 400", async () => {
    await expect(previewPlacement(TEACHER, request([{ classId: "p1" }], { format: "other" }))).rejects.toBeInstanceOf(
      CurriculumRequestError
    );
    await expect(
      previewPlacement(TEACHER, request([{ classId: "p1", units: { nope: { skip: true } } }]))
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("confirm", () => {
  it("creates one private REVIEW run and one revision per unit per section", async () => {
    const result = await place(request([{ classId: "p1", startDate: "2027-01-04" }, { classId: "p2", startDate: "2027-01-11" }]));

    expect(result.targets.map((t) => t.status)).toEqual(["done", "done"]);
    expect(db.state.runs).toHaveLength(4);
    expect(db.state.revisions).toHaveLength(4);
    expect(db.state.placements).toHaveLength(4);
    expect(db.state.imports).toHaveLength(1);
    for (const run of db.state.runs) {
      expect(run).toMatchObject({ kind: "MANUAL_UNIT", status: "REVIEW", userId: TEACHER });
      const revision = db.state.revisions.find((r) => r.runId === run.id)!;
      expect(revision.version).toBe(run.updatedAt);
      expect(revision.drafts).toEqual(run.drafts);
    }
    const [p1, p2] = ["p1", "p2"].map((c) => db.state.runs.find((r) => r.classId === c)!);
    expect(p1.drafts.assignments[0].dueDate).toBe("2027-01-08T04:59:00.000Z");
    expect(p2.drafts.assignments[0].dueDate).toBe("2027-01-15T04:59:00.000Z");
    expect(p1.input.curriculum).toMatchObject({ id: "sample-motion", unitKey: "position-and-velocity" });
    expect(p1.outline.title).toBe("Position and velocity");
    expect(result.targets[0].units.every((u) => typeof u.runId === "string")).toBe(true);
  });

  it("never creates posts, notifications, grades or topics", async () => {
    await place(request([{ classId: "p1" }, { classId: "p2" }]));
    for (const fn of Object.values(db.untouchable)) expect(fn).not.toHaveBeenCalled();
  });

  it("is idempotent: confirming again writes nothing", async () => {
    const body = request([{ classId: "p1", startDate: "2027-01-04" }]);
    await place(body);
    const again = await place(body);
    expect(again.totals).toMatchObject({ create: 0, update: 0, unchanged: 2 });
    expect(again.importId).toBeNull();
    expect(db.state.runs).toHaveLength(2);
    expect(db.state.revisions).toHaveLength(2);
    expect(db.prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("refuses a stale or replayed token", async () => {
    const body = request([{ classId: "p1" }]);
    const plan = await previewPlacement(TEACHER, body);
    await confirmPlacement(TEACHER, body, plan.token);
    await expect(confirmPlacement(TEACHER, body, plan.token)).rejects.toMatchObject({ status: 409 });
    expect(db.state.runs).toHaveLength(2);
  });

  it("adds a revision to the same run when the section's dates change", async () => {
    await place(request([{ classId: "p1", startDate: "2027-01-04" }]));
    const before = db.state.runs.map((r) => r.updatedAt.getTime());
    const result = await place(request([{ classId: "p1", startDate: "2027-01-11" }]));
    expect(result.totals).toMatchObject({ create: 0, update: 2 });
    expect(db.state.runs).toHaveLength(2);
    expect(db.state.revisions).toHaveLength(4);
    db.state.runs.forEach((run, i) => {
      expect(run.updatedAt.getTime()).toBeGreaterThan(before[i]);
      expect(run.status).toBe("REVIEW");
    });
    expect(db.state.runs[0].drafts.assignments[0].dueDate).toBe("2027-01-15T04:59:00.000Z");
  });

  it("keeps a teacher's edits instead of overwriting them", async () => {
    await place(request([{ classId: "p1", startDate: "2027-01-04" }]));
    const edited = db.state.runs[0];
    edited.updatedAt = new Date(edited.updatedAt.getTime() + 5000);
    edited.drafts = { ...edited.drafts, material: { title: "Mine", body: "Rewritten" } };

    const result = await place(request([{ classId: "p1", startDate: "2027-01-11" }]));
    expect(result.targets[0].units.map((u) => u.action)).toEqual(["edited", "update"]);
    expect(edited.drafts.material.title).toBe("Mine");
  });

  it("never touches a unit that has been released", async () => {
    await place(request([{ classId: "p1", startDate: "2027-01-04" }]));
    db.state.runs[0].status = "PUBLISHED";
    const snapshot = clone(db.state.runs[0].drafts);
    const result = await place(request([{ classId: "p1", startDate: "2027-01-11" }]));
    expect(result.targets[0].units[0].action).toBe("released");
    expect(db.state.runs[0].drafts).toEqual(snapshot);
    expect(db.state.runs).toHaveLength(2);
  });

  it("leaves skipped units out and places them later without duplicating the rest", async () => {
    await place(request([{ classId: "p1", units: { acceleration: { skip: true } } }]));
    expect(db.state.runs).toHaveLength(1);
    const result = await place(request([{ classId: "p1" }]));
    expect(result.totals).toMatchObject({ create: 1, unchanged: 1 });
    expect(db.state.runs).toHaveLength(2);
  });

  it("places the remaining section when one already has the curriculum", async () => {
    await place(request([{ classId: "p1" }]));
    const result = await place(request([{ classId: "p1" }, { classId: "p2" }]));
    expect(result.targets.map((t) => t.counts.create)).toEqual([0, 2]);
    expect(db.state.runs.filter((r) => r.classId === "p1")).toHaveLength(2);
    expect(db.state.imports).toHaveLength(1);
  });

  it("recreates a unit whose run no longer exists, reusing the placement row", async () => {
    await place(request([{ classId: "p1" }]));
    db.state.runs.shift();
    const result = await place(request([{ classId: "p1" }]));
    expect(result.totals).toMatchObject({ create: 1, unchanged: 1 });
    expect(db.state.placements).toHaveLength(2);
    expect(db.state.runs).toHaveLength(2);
  });

  it("reports a section that lost a race as a conflict and writes nothing for it", async () => {
    const body = request([{ classId: "p1" }, { classId: "p2" }]);
    const plan = await previewPlacement(TEACHER, body);
    // Another request places the first unit of p1 after this one planned.
    const create = db.prisma.agentRun.create.getMockImplementation()!;
    db.prisma.agentRun.create.mockImplementationOnce(async (args: any) => {
      db.state.placements.push({
        id: "rival", classId: "p1", curriculumKey: "sample-motion", unitKey: "position-and-velocity",
        runId: "rival-run", draftsHash: "x", runVersion: new Date(),
      });
      return create(args);
    });
    const result = await confirmPlacement(TEACHER, body, plan.token);
    expect(result.targets.map((t) => t.status)).toEqual(["conflict", "done"]);
    expect(db.state.runs.every((r) => r.classId === "p2")).toBe(true);
    expect(db.state.revisions).toHaveLength(2);
  });

  it("surfaces unexpected database errors instead of reporting success", async () => {
    const body = request([{ classId: "p1" }]);
    const plan = await previewPlacement(TEACHER, body);
    db.state.failTransaction = () => {
      throw new Error("connection lost");
    };
    await expect(confirmPlacement(TEACHER, body, plan.token)).rejects.toThrow("connection lost");
    expect(db.state.runs).toHaveLength(0);
  });
});

describe("reuse", () => {
  it("returns only the caller's own earlier uploads", async () => {
    const result = await place(request([{ classId: "p1" }]));
    expect((await loadImportDocument(TEACHER, result.importId!))?.id).toBe("sample-motion");
    expect(await loadImportDocument("someone-else", result.importId!)).toBeNull();
  });

  it("turns a class's saved units into a curriculum and places it in another section", async () => {
    await place(request([{ classId: "p1", startDate: "2027-01-04" }]));
    db.state.runs.push({ id: "broken", classId: "p1", status: "REVIEW", input: {}, outline: null, drafts: { assignments: [] } });

    const saved = await loadSavedUnitsDocument("p1");
    expect(saved).toMatchObject({ id: savedUnitsCurriculumId("p1"), title: "Saved units from Physics p1 (P1)" });
    expect(saved!.units.map((u) => u.title)).toEqual(["Position and velocity", "Acceleration"]);
    expect(saved!.units[0].assignments[0].dueDate).toBe("2027-01-08T04:59:00.000Z");

    const result = await place(request([{ classId: "p1" }, { classId: "p2" }], saved));
    expect(result.targets[0].units.every((u) => u.action === "source")).toBe(true);
    expect(result.targets[1].counts.create).toBe(2);
    expect(db.state.runs.filter((r) => r.classId === "p1")).toHaveLength(3);
    expect(db.state.runs.find((r) => r.classId === "p2")!.drafts.assignments[0].dueDate).toBe("2027-01-08T04:59:00.000Z");
  });

  it("has nothing to export for a class without saved units", async () => {
    expect(await loadSavedUnitsDocument("p2")).toBeNull();
  });
});
