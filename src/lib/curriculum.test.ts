import { describe, expect, it } from "vitest";
import { unitDraftsSchema } from "@/lib/agent/schemas";
import {
  SAMPLE_CURRICULUM,
  addCalendarDays,
  findUnknownOverrides,
  parseCurriculum,
  parseCurriculumText,
  placementRequestSchema,
  resolveUnit,
  savedUnitsCurriculumId,
  zonedDateTimeToUtc,
} from "./curriculum";

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const NY = "America/New_York";

describe("curriculum format", () => {
  it("accepts the bundled sample", () => {
    const parsed = parseCurriculum(clone(SAMPLE_CURRICULUM));
    expect(parsed.ok).toBe(true);
  });

  it("names the supported version when the file is newer", () => {
    const parsed = parseCurriculum({ ...clone(SAMPLE_CURRICULUM), version: 2 });
    expect(parsed).toMatchObject({ ok: false, issues: [{ path: "version" }] });
  });

  it("rejects a file without the format marker", () => {
    expect(parseCurriculum({ units: [] })).toMatchObject({ ok: false, issues: [{ path: "format" }] });
    expect(parseCurriculum([])).toMatchObject({ ok: false });
  });

  it("rejects unknown fields rather than dropping them", () => {
    const doc = clone(SAMPLE_CURRICULUM) as unknown as { units: Record<string, unknown>[] };
    doc.units[0].publish = true;
    expect(parseCurriculum(doc).ok).toBe(false);
  });

  it("reports duplicate unit and assignment keys with their path", () => {
    const doc = clone(SAMPLE_CURRICULUM);
    doc.units[1].key = doc.units[0].key;
    doc.units[0].assignments[1].key = doc.units[0].assignments[0].key;
    const parsed = parseCurriculum(doc);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["units[1].key", "units[0].assignments[1].key"])
    );
  });

  it("treats a positional key as taken", () => {
    const doc = clone(SAMPLE_CURRICULUM);
    doc.units[1].assignments.push({ ...doc.units[1].assignments[0], key: "a1" });
    expect(parseCurriculum(doc).ok).toBe(false);
  });

  it("returns issues instead of throwing on bad JSON or oversized text", () => {
    expect(parseCurriculumText("{nope").ok).toBe(false);
    expect(parseCurriculumText(" ".repeat(400_001)).ok).toBe(false);
    expect(parseCurriculumText(JSON.stringify(SAMPLE_CURRICULUM)).ok).toBe(true);
  });

  it("builds a valid curriculum id from a class id", () => {
    expect(savedUnitsCurriculumId("ckX_12")).toBe("saved-units.ckx_12");
  });
});

describe("dates", () => {
  it("adds calendar days across month and year ends", () => {
    expect(addCalendarDays("2027-01-30", 3)).toBe("2027-02-02");
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("uses the zone's offset for that day, including daylight saving", () => {
    expect(zonedDateTimeToUtc("2027-01-15", "23:59", NY).toISOString()).toBe("2027-01-16T04:59:00.000Z");
    expect(zonedDateTimeToUtc("2027-07-15", "23:59", NY).toISOString()).toBe("2027-07-16T03:59:00.000Z");
    expect(zonedDateTimeToUtc("2027-07-15", "08:00", "UTC").toISOString()).toBe("2027-07-15T08:00:00.000Z");
    expect(zonedDateTimeToUtc("2027-07-15", "08:00", "Asia/Kolkata").toISOString()).toBe("2027-07-15T02:30:00.000Z");
  });
});

describe("resolveUnit", () => {
  const [first, second] = SAMPLE_CURRICULUM.units;

  it("schedules relative due dates from the section start", () => {
    const resolved = resolveUnit(second, { startDate: "2027-01-04" }, NY);
    expect(resolved.startDate).toBe("2027-01-18");
    expect(resolved.due[0]).toMatchObject({ source: "relative", dueDate: "2027-01-24T04:59:00.000Z" });
    expect(resolved.drafts.assignments[0].dueDate).toBe("2027-01-24T04:59:00.000Z");
    expect(resolved.warnings).toEqual([]);
  });

  it("honours the section's due time", () => {
    const resolved = resolveUnit(first, { startDate: "2027-01-04", dueTime: "08:00" }, NY);
    expect(resolved.due[0].dueDate).toBe("2027-01-07T13:00:00.000Z");
  });

  it("leaves relative dates unset, with a warning, when there is no start date", () => {
    const resolved = resolveUnit(first, {}, NY);
    expect(resolved.due.every((d) => d.dueDate === null && d.source === "none")).toBe(true);
    expect(resolved.drafts.assignments[0]).not.toHaveProperty("dueDate");
    expect(resolved.warnings).toHaveLength(1);
  });

  it("falls back to the file's absolute date", () => {
    const unit = clone(first);
    unit.assignments[0].dueDate = "2027-03-01T10:00:00-05:00";
    const resolved = resolveUnit(unit, {}, NY);
    expect(resolved.due[0]).toMatchObject({ source: "file", dueDate: "2027-03-01T15:00:00.000Z" });
  });

  it("lets a section override a unit start, a single due date, or remove one", () => {
    const resolved = resolveUnit(
      first,
      {
        startDate: "2027-01-04",
        units: {
          [first.key]: {
            startDate: "2027-02-01",
            due: { "number-line": null, "velocity-table": "2027-02-20T17:00:00Z" },
          },
        },
      },
      NY
    );
    expect(resolved.startDate).toBe("2027-02-01");
    expect(resolved.due).toMatchObject([
      { key: "number-line", dueDate: null, source: "override" },
      { key: "velocity-table", dueDate: "2027-02-20T17:00:00.000Z", source: "override" },
    ]);
    expect(resolved.warnings).toEqual([]);
  });

  it("marks a skipped unit", () => {
    expect(resolveUnit(first, { units: { [first.key]: { skip: true } } }, NY).skipped).toBe(true);
  });

  it("builds an outline only when objectives and lessons are both present", () => {
    expect(resolveUnit(first, {}, NY).outline?.title).toBe(first.title);
    expect(resolveUnit(second, {}, NY).outline).toBeNull();
  });

  it("produces drafts the Unit Builder schema accepts, without import-only fields", () => {
    const resolved = resolveUnit(first, { startDate: "2027-01-04" }, NY);
    expect(unitDraftsSchema.safeParse(resolved.drafts).success).toBe(true);
    expect(Object.keys(resolved.drafts.assignments[0]).sort()).toEqual(
      ["dueDate", "instructions", "points", "questions", "title"]
    );
  });
});

describe("placement request", () => {
  const base = { document: SAMPLE_CURRICULUM, timeZone: NY };

  it("rejects duplicate sections, bad dates and unknown zones", () => {
    const parse = (extra: object) => placementRequestSchema.safeParse({ ...base, ...extra }).success;
    expect(parse({ targets: [{ classId: "c1" }] })).toBe(true);
    expect(parse({ targets: [] })).toBe(false);
    expect(parse({ targets: [{ classId: "c1" }, { classId: "c1" }] })).toBe(false);
    expect(parse({ targets: [{ classId: "c1", startDate: "2027-02-30" }] })).toBe(false);
    expect(parse({ targets: [{ classId: "c1", dueTime: "24:00" }] })).toBe(false);
    expect(parse({ targets: [{ classId: "c1" }], timeZone: "Mars/Olympus" })).toBe(false);
    expect(parse({ targets: [{ classId: "c1", publish: true }] })).toBe(false);
  });

  it("finds overrides for units and assignments that do not exist", () => {
    const issues = findUnknownOverrides(SAMPLE_CURRICULUM, [
      { classId: "c1", units: { nope: { skip: true }, acceleration: { due: { a1: null, a9: null } } } },
    ]);
    expect(issues.map((issue) => issue.path)).toEqual([
      "targets[0].units.nope",
      "targets[0].units.acceleration.due.a9",
    ]);
  });
});
