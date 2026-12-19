import { describe, expect, it } from "vitest";
import {
  checkStatusChange,
  createPersonSchema,
  diffFields,
  generateExternalId,
  isValidExternalId,
  normalizeExternalId,
  parseDateOnly,
  statusChangeSchema,
  toDetailView,
  toDirectoryView,
  updatePersonSchema,
  type PersonRow,
} from "@/lib/records";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const row: PersonRow = {
  id: "p1",
  givenName: "Alex",
  familyName: "Rivera",
  preferredName: "Lex",
  dateOfBirth: d("2011-04-02"),
  email: "lex@example.test",
  phone: "555-0100",
  notes: "Private note",
  userId: "u1",
  createdAt: d("2026-08-01"),
  updatedAt: d("2026-08-02"),
  student: {
    id: "s1",
    studentNumber: "S-0001",
    gradeLevel: "9",
    enrolledOn: d("2026-08-20"),
    status: "ACTIVE",
    statusEffectiveOn: d("2026-08-20"),
  },
  staff: {
    id: "e1",
    employeeNumber: "E-0001",
    jobTitle: "Library aide",
    department: null,
    hiredOn: d("2026-09-01"),
    status: "SEPARATED",
    statusEffectiveOn: d("2026-11-01"),
  },
};

describe("external IDs", () => {
  it("normalizes case and whitespace", () => {
    expect(normalizeExternalId("  s-001 ")).toBe("S-001");
  });
  it("rejects unsafe characters", () => {
    expect(isValidExternalId("S 001")).toBe(false);
    expect(isValidExternalId("-S1")).toBe(false);
    expect(isValidExternalId("S")).toBe(false);
    expect(isValidExternalId("S-001")).toBe(true);
  });
  it("generates valid, prefixed IDs", () => {
    const id = generateExternalId("S", Buffer.from([0, 1, 2, 3, 31, 32, 63, 255]));
    expect(id).toBe("S-0123Z0ZZ");
    expect(id.length).toBe(10);
    expect(isValidExternalId(generateExternalId("E"))).toBe(true);
  });
});

describe("parseDateOnly", () => {
  it("accepts real calendar dates only", () => {
    expect(parseDateOnly("2026-02-28")?.toISOString()).toBe("2026-02-28T00:00:00.000Z");
    expect(parseDateOnly("2026-02-30")).toBeNull();
    expect(parseDateOnly("2026-2-1")).toBeNull();
  });
});

describe("createPersonSchema", () => {
  it("requires at least one role", () => {
    expect(createPersonSchema.safeParse({ givenName: "A", familyName: "B" }).success).toBe(false);
  });
  it("allows dual student and staff and normalizes IDs and blanks", () => {
    const r = createPersonSchema.parse({
      givenName: " Alex ",
      familyName: "Rivera",
      preferredName: "",
      email: "LEX@Example.TEST",
      student: { studentNumber: "s-9" },
      staff: { employeeNumber: "e-9", jobTitle: "Aide" },
    });
    expect(r.givenName).toBe("Alex");
    expect(r.preferredName).toBeNull();
    expect(r.email).toBe("lex@example.test");
    expect(r.student?.studentNumber).toBe("S-9");
    expect(r.staff?.employeeNumber).toBe("E-9");
  });
  it("rejects unknown fields", () => {
    expect(
      createPersonSchema.safeParse({ givenName: "A", familyName: "B", student: {}, userId: "x" }).success
    ).toBe(false);
  });
});

describe("updatePersonSchema", () => {
  it("does not allow changing external IDs", () => {
    expect(updatePersonSchema.safeParse({ student: { studentNumber: "S-2" } }).success).toBe(false);
    expect(updatePersonSchema.safeParse({ staff: { employeeNumber: "E-2" } }).success).toBe(false);
  });
  it("rejects an empty edit", () => {
    expect(updatePersonSchema.safeParse({}).success).toBe(false);
  });
});

describe("statusChangeSchema", () => {
  it("only accepts statuses valid for the record kind", () => {
    expect(statusChangeSchema.safeParse({ kind: "STUDENT", status: "GRADUATED", effectiveOn: "2026-12-01" }).success).toBe(true);
    expect(statusChangeSchema.safeParse({ kind: "STAFF", status: "GRADUATED", effectiveOn: "2026-12-01" }).success).toBe(false);
  });
});

describe("checkStatusChange", () => {
  const current = { status: "ACTIVE", statusEffectiveOn: d("2026-09-01") };
  it("accepts an ordered change", () => {
    expect(checkStatusChange(current, { status: "WITHDRAWN", effectiveOn: "2026-12-01" }, "2026-12-19")).toBeNull();
  });
  it("rejects a no-op, a backdated change and a future change", () => {
    expect(checkStatusChange(current, { status: "ACTIVE", effectiveOn: "2026-12-01" }, "2026-12-19")).toMatch(/already/);
    expect(checkStatusChange(current, { status: "INACTIVE", effectiveOn: "2026-08-31" }, "2026-12-19")).toMatch(/before/);
    expect(checkStatusChange(current, { status: "INACTIVE", effectiveOn: "2026-12-20" }, "2026-12-19")).toMatch(/future/);
  });
});

describe("views", () => {
  it("directory view omits sensitive and account fields", () => {
    const v = toDirectoryView(row);
    const json = JSON.stringify(v);
    for (const secret of ["2011-04-02", "lex@example.test", "555-0100", "Private note", "u1"]) {
      expect(json).not.toContain(secret);
    }
    expect(v.displayName).toBe("Lex Rivera");
    expect(v.student?.current).toBe(true);
    expect(v.staff?.current).toBe(false);
  });
  it("detail view serializes calendar dates", () => {
    const v = toDetailView(row, { email: "account@example.test" });
    expect(v.dateOfBirth).toBe("2011-04-02");
    expect(v.student?.enrolledOn).toBe("2026-08-20");
    expect(v.account).toEqual({ userId: "u1", email: "account@example.test" });
  });
});

describe("diffFields", () => {
  it("records non-sensitive values and redacts sensitive ones", () => {
    const changes = diffFields(
      { givenName: "Alex", phone: "1", dateOfBirth: d("2011-04-02"), preferredName: null },
      { givenName: "Alexis", phone: "2", dateOfBirth: "2011-04-02", preferredName: undefined }
    );
    expect(changes).toEqual([
      { field: "givenName", before: "Alex", after: "Alexis" },
      { field: "phone", redacted: true },
    ]);
  });
  it("compares dates by calendar day and supports a prefix", () => {
    expect(diffFields({ enrolledOn: d("2026-08-20") }, { enrolledOn: d("2026-08-21") }, "student.")).toEqual([
      { field: "student.enrolledOn", before: "2026-08-20", after: "2026-08-21" },
    ]);
  });
});
