import { ClassRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
  mockPrisma: {
    classMembership: {
      findUnique: vi.fn(),
    },
    agentRun: {
      findFirst: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db", () => ({
  prisma: mockPrisma,
}));

import {
  PRINTABLE_RUN_STATUSES,
  buildLessonPrintHref,
  buildPrintableLessonPacket,
  estimateWorkspaceLines,
  formatDueDate,
  formatPacketDate,
  formatSavedTimestamp,
  isValidCalendarDate,
  loadPrintableLessonPacket,
  parseInlineSpans,
  parsePrintSearchParams,
  parseReadableBlocks,
  shouldShowMaterialHeading,
} from "./lesson-print";

const VERSION_ISO = "2026-12-19T16:30:00.123Z";
const VERSION_DATE = new Date(VERSION_ISO);

function makeRunFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "run_circular_1",
    classId: "cls_physics",
    status: "REVIEW",
    updatedAt: VERSION_DATE,
    outline: {
      title: "Uniform Circular Motion",
      objectives: ["SECRET_OBJECTIVE: Derive centripetal acceleration"],
      lessons: [
        {
          title: "SECRET_LESSON_PLAN",
          summary: "AI internal planning note for teacher only",
        },
      ],
    },
    drafts: {
      material: {
        title: "Centripetal Force & Circular Motion",
        body: [
          "## Key Idea",
          "An object moving at constant speed in a circle accelerates toward the **center**.",
          "",
          "- Centripetal acceleration: `a_c = v^2 / r`",
          "- Read more at [OpenStax Physics](https://openstax.org/books/college-physics-2e)",
          "- Unsafe link [Click](javascript:alert(1))",
        ].join("\n"),
        teacherNotes: "TEACHER_ONLY_NOTE_DO_NOT_PRINT",
      },
      assignments: [
        {
          title: "Circular Track Warm-Up",
          instructions: "Show all work clearly and include units in every final answer.",
          points: 20,
          dueDate: "2027-01-12",
          questions: [
            "Define centripetal acceleration in your own words.",
            "A 1200 kg car rounds a flat curve of radius 45 m at 15 m/s. Calculate the centripetal force and explain which physical force provides it.",
          ],
          answerKey: "SECRET_ANSWER_KEY_6000N",
        },
        {
          title: "Lab Reflection Check-In",
          instructions: "Complete after finishing the turntable lab.",
          points: 0,
          questions: ["What surprised you most about the direction of the tension vector?"],
        },
      ],
      review: {
        summary: "AI_REVIEW_SHOULD_NEVER_PRINT",
        clarityScore: 5,
      },
    },
    class: {
      id: "cls_physics",
      name: "Physics",
      section: "Period 2 · 2026-27",
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildLessonPrintHref", () => {
  it("encodes classId, runId, ISO updatedAt, and optional dates cleanly", () => {
    expect(buildLessonPrintHref("cls_1", "run_1", VERSION_DATE)).toBe(
      `/class/cls_1/print/run_1?version=${encodeURIComponent(VERSION_ISO)}`
    );

    expect(
      buildLessonPrintHref("cls_1", "run_1", VERSION_ISO, {
        date: "2027-01-07",
        dueDate: "2027-01-12",
      })
    ).toBe(
      `/class/cls_1/print/run_1?version=${encodeURIComponent(VERSION_ISO)}&date=2027-01-07&dueDate=2027-01-12`
    );
  });
});

describe("date and query parameter validation", () => {
  it("validates real calendar dates and rejects impossible ones", () => {
    expect(isValidCalendarDate("2026-02-28")).toBe(true);
    expect(isValidCalendarDate("2028-02-29")).toBe(true);
    expect(isValidCalendarDate("2026-02-29")).toBe(false);
    expect(isValidCalendarDate("2026-02-30")).toBe(false);
    expect(isValidCalendarDate("2026-13-01")).toBe(false);
    expect(isValidCalendarDate("01-07-2027")).toBe(false);
  });

  it("accepts ISO version with Z or timezone offset and optional YYYY-MM-DD dates", () => {
    const okUtc = parsePrintSearchParams({
      version: VERSION_ISO,
      date: "2027-01-07",
      dueDate: "2027-01-12",
    });
    expect(okUtc).toEqual({
      ok: true,
      data: {
        version: VERSION_ISO,
        date: "2027-01-07",
        dueDate: "2027-01-12",
      },
    });

    const okOffset = parsePrintSearchParams({
      version: "2026-12-19T11:30:00.123-05:00",
      date: "",
      dueDate: "   ",
    });
    expect(okOffset).toEqual({
      ok: true,
      data: {
        version: "2026-12-19T11:30:00.123-05:00",
        date: undefined,
        dueDate: undefined,
      },
    });
  });

  it("rejects missing, naive, malformed, or duplicated version parameters", () => {
    expect(parsePrintSearchParams(undefined)).toMatchObject({
      ok: false,
      code: "INVALID_VERSION",
    });
    expect(parsePrintSearchParams({ version: "2026-12-19" })).toMatchObject({
      ok: false,
      code: "INVALID_VERSION",
    });
    expect(parsePrintSearchParams({ version: "2026-12-19T16:30:00" })).toMatchObject({
      ok: false,
      code: "INVALID_VERSION",
    });
    expect(
      parsePrintSearchParams({ version: [VERSION_ISO, VERSION_ISO] })
    ).toMatchObject({
      ok: false,
      code: "INVALID_VERSION",
    });
  });

  it("rejects invalid optional date or dueDate query params", () => {
    expect(
      parsePrintSearchParams({ version: VERSION_ISO, date: "2026-02-30" })
    ).toMatchObject({
      ok: false,
      code: "INVALID_DATE",
    });
    expect(
      parsePrintSearchParams({ version: VERSION_ISO, dueDate: "next-friday" })
    ).toMatchObject({
      ok: false,
      code: "INVALID_DATE",
    });
    expect(
      parsePrintSearchParams({
        version: VERSION_ISO,
        date: ["2027-01-07", "2027-01-08"],
      })
    ).toMatchObject({
      ok: false,
      code: "INVALID_DATE",
    });
  });

  it("formats validated dates and revision timestamps deterministically in UTC", () => {
    expect(formatPacketDate("2027-01-07")).toBe("January 7, 2027");
    expect(formatPacketDate("2026-12-19T00:15:00.000Z")).toBe("December 19, 2026");
    expect(formatSavedTimestamp(VERSION_ISO)).toContain("Dec 19, 2026");
    expect(formatSavedTimestamp(VERSION_ISO)).toContain("UTC");
  });

  it("prints the teacher's local deadline across a UTC date boundary", () => {
    expect(formatDueDate("2027-01-08T04:59:00Z", "America/New_York")).toContain(
      "January 7, 2027"
    );
    expect(formatDueDate("2027-01-08T04:59:00Z", "Invalid/Zone")).toContain(
      "January 8, 2027"
    );
  });
});

describe("loadPrintableLessonPacket server enforcement", () => {
  it("denies non-members, students, and guardians before querying agentRun", async () => {
    for (const membership of [
      null,
      { id: "m_s", classId: "cls_physics", userId: "u_stu", role: ClassRole.STUDENT },
      { id: "m_g", classId: "cls_physics", userId: "u_grd", role: ClassRole.GUARDIAN },
    ]) {
      vi.clearAllMocks();
      mockPrisma.classMembership.findUnique.mockResolvedValue(membership);

      const res = await loadPrintableLessonPacket({
        userId: "u_test",
        classId: "cls_physics",
        runId: "run_circular_1",
        searchParams: { version: VERSION_ISO },
      });

      expect(res).toMatchObject({ ok: false, status: 403, code: "FORBIDDEN" });
      expect(mockPrisma.agentRun.findFirst).not.toHaveBeenCalled();
    }
  });

  it("rejects invalid version or date params for teachers before querying agentRun", async () => {
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m_t",
      classId: "cls_physics",
      userId: "u_teacher",
      role: ClassRole.TEACHER,
    });

    const missingVersion = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: {},
    });
    expect(missingVersion).toMatchObject({
      ok: false,
      status: 400,
      code: "INVALID_VERSION",
    });

    const badDate = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: VERSION_ISO, dueDate: "2026-02-30" },
    });
    expect(badDate).toMatchObject({
      ok: false,
      status: 400,
      code: "INVALID_DATE",
    });

    expect(mockPrisma.agentRun.findFirst).not.toHaveBeenCalled();
  });

  it("allows OWNER and TEACHER for REVIEW and PUBLISHED runs and enforces exact class+run+updatedAt", async () => {
    for (const role of [ClassRole.OWNER, ClassRole.TEACHER]) {
      for (const status of PRINTABLE_RUN_STATUSES) {
        vi.clearAllMocks();
        mockPrisma.classMembership.findUnique.mockResolvedValue({
          id: "m_t",
          classId: "cls_physics",
          userId: "u_teacher",
          role,
        });
        mockPrisma.agentRun.findFirst.mockResolvedValue(
          makeRunFixture({ status })
        );

        const res = await loadPrintableLessonPacket({
          userId: "u_teacher",
          classId: "cls_physics",
          runId: "run_circular_1",
          searchParams: {
            version: VERSION_ISO,
            date: "2027-01-07",
            dueDate: "2027-01-08T04:59:00Z",
            tz: "America/New_York",
          },
        });

        expect(res.ok).toBe(true);
        if (!res.ok) continue;

        expect(res.meta).toEqual({
          classId: "cls_physics",
          status,
          savedAtIso: VERSION_ISO,
        });
        expect(res.packet.className).toBe("Physics");
        expect(res.packet.classSection).toBe("Period 2 · 2026-27");
        expect(res.packet.unitTitle).toBe("Uniform Circular Motion");
        expect(res.packet.lessonDate).toBe("January 7, 2027");
        expect(res.packet.dueDate).toContain("January 7, 2027");
        expect(res.packet.totalPoints).toBe(20);
        expect(res.packet.assignments[0].dueDate).toBe("January 12, 2027");
        expect(res.packet.assignments[1].points).toBe(0);
        expect(shouldShowMaterialHeading(res.packet)).toBe(true);

        // Verify Prisma query enforces exact classId + runId + updatedAt + REVIEW/PUBLISHED
        // and never selects review, model, error, input, publication, userId, or class secrets.
        const queryArg = mockPrisma.agentRun.findFirst.mock.calls[0][0];
        expect(queryArg.where).toEqual({
          id: "run_circular_1",
          classId: "cls_physics",
          status: { in: ["REVIEW", "PUBLISHED"] },
          updatedAt: VERSION_DATE,
        });
        expect(queryArg.select.review).toBeUndefined();
        expect(queryArg.select.error).toBeUndefined();
        expect(queryArg.select.model).toBeUndefined();
        expect(queryArg.select.input).toBeUndefined();
        expect(queryArg.select.publication).toBeUndefined();
        expect(queryArg.select.userId).toBeUndefined();
        expect(queryArg.select.revisions).toBeUndefined();
        expect(queryArg.select.class.select.joinCode).toBeUndefined();
        expect(queryArg.select.class.select.ownerId).toBeUndefined();
        expect(queryArg.select.class.select.joinPermission).toBeUndefined();
      }
    }
  });

  it("matches timezone-offset ISO version strings representing the exact same instant", async () => {
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m_t",
      classId: "cls_physics",
      userId: "u_teacher",
      role: ClassRole.OWNER,
    });
    mockPrisma.agentRun.findFirst.mockResolvedValue(makeRunFixture());

    const res = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: "2026-12-19T11:30:00.123-05:00" },
    });

    expect(res.ok).toBe(true);
    const queryArg = mockPrisma.agentRun.findFirst.mock.calls[0][0];
    expect(queryArg.where.updatedAt.getTime()).toBe(VERSION_DATE.getTime());
  });

  it("rejects non-REVIEW/PUBLISHED statuses even if returned by a mock", async () => {
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m_t",
      classId: "cls_physics",
      userId: "u_teacher",
      role: ClassRole.OWNER,
    });

    for (const status of [
      "PENDING",
      "PLANNING",
      "AUTHORING",
      "REVIEWING",
      "PUBLISHING",
      "FAILED",
    ]) {
      mockPrisma.agentRun.findFirst.mockResolvedValue(makeRunFixture({ status }));

      const res = await loadPrintableLessonPacket({
        userId: "u_teacher",
        classId: "cls_physics",
        runId: "run_circular_1",
        searchParams: { version: VERSION_ISO },
      });

      expect(res).toMatchObject({ ok: false, status: 404, code: "REVISION_NOT_FOUND" });
    }
  });

  it("rejects stale updatedAt (even 1ms drift), wrong runId, and cross-class mismatches", async () => {
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m_t",
      classId: "cls_physics",
      userId: "u_teacher",
      role: ClassRole.TEACHER,
    });

    mockPrisma.agentRun.findFirst.mockResolvedValue(
      makeRunFixture({ updatedAt: new Date(VERSION_DATE.getTime() + 1) })
    );
    const staleRes = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: VERSION_ISO },
    });
    expect(staleRes).toMatchObject({ ok: false, status: 404, code: "REVISION_NOT_FOUND" });

    mockPrisma.agentRun.findFirst.mockResolvedValue(
      makeRunFixture({ classId: "cls_other" })
    );
    const crossClassRes = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: VERSION_ISO },
    });
    expect(crossClassRes).toMatchObject({
      ok: false,
      status: 404,
      code: "REVISION_NOT_FOUND",
    });

    mockPrisma.agentRun.findFirst.mockResolvedValue(
      makeRunFixture({ id: "run_different" })
    );
    const wrongRunRes = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: VERSION_ISO },
    });
    expect(wrongRunRes).toMatchObject({
      ok: false,
      status: 404,
      code: "REVISION_NOT_FOUND",
    });

    mockPrisma.agentRun.findFirst.mockResolvedValue(null);
    const missingRes = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: VERSION_ISO },
    });
    expect(missingRes).toMatchObject({ ok: false, status: 404, code: "REVISION_NOT_FOUND" });
  });

  it("returns 422 when saved drafts fail student schema validation or contain invalid assignment dates", async () => {
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m_t",
      classId: "cls_physics",
      userId: "u_teacher",
      role: ClassRole.OWNER,
    });
    mockPrisma.agentRun.findFirst.mockResolvedValue(
      makeRunFixture({
        drafts: { assignments: [], material: { title: "Only title", body: "" } },
      })
    );

    const incomplete = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: VERSION_ISO },
    });
    expect(incomplete).toMatchObject({ ok: false, status: 422, code: "INVALID_DRAFTS" });

    mockPrisma.agentRun.findFirst.mockResolvedValue(
      makeRunFixture({
        drafts: {
          material: { title: "Reading", body: "Body text." },
          assignments: [
            {
              title: "Warm-up",
              instructions: "Do the work.",
              points: 10,
              dueDate: "2027-02-30",
              questions: ["Question 1?"],
            },
          ],
        },
      })
    );
    const badAssignmentDate = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: VERSION_ISO },
    });
    expect(badAssignmentDate).toMatchObject({
      ok: false,
      status: 422,
      code: "INVALID_DRAFTS",
    });
  });

  it("strips AI review, outline objectives/lessons, teacher notes, and answer keys from the packet DTO", async () => {
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m_t",
      classId: "cls_physics",
      userId: "u_teacher",
      role: ClassRole.OWNER,
    });
    mockPrisma.agentRun.findFirst.mockResolvedValue(makeRunFixture());

    const res = await loadPrintableLessonPacket({
      userId: "u_teacher",
      classId: "cls_physics",
      runId: "run_circular_1",
      searchParams: { version: VERSION_ISO },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const serialized = JSON.stringify(res.packet);
    expect(serialized).not.toContain("SECRET_OBJECTIVE");
    expect(serialized).not.toContain("SECRET_LESSON_PLAN");
    expect(serialized).not.toContain("TEACHER_ONLY_NOTE");
    expect(serialized).not.toContain("SECRET_ANSWER_KEY");
    expect(serialized).not.toContain("AI_REVIEW_SHOULD_NEVER_PRINT");
    expect(serialized).not.toContain("run_circular_1");
    expect(serialized).not.toContain("REVIEW");
    expect(serialized).not.toContain("javascript:alert");
  });
});

describe("buildPrintableLessonPacket, readable parsing, and workspace sizing", () => {
  it("falls back to material title for manual units without an outline and avoids duplicate headings", () => {
    const packet = buildPrintableLessonPacket({
      className: "Honors Physics",
      classSection: null,
      outlineTitle: null,
      drafts: {
        material: {
          title: "Energy Conservation Notes",
          body: "Mechanical energy is conserved when no non-conservative work occurs.",
        },
        assignments: [
          {
            title: "Track Energy Lab",
            instructions: "Record measurements.",
            points: 15,
            questions: ["Calculate potential energy at the top of the ramp."],
          },
        ],
      },
    });

    expect(packet.unitTitle).toBe("Energy Conservation Notes");
    expect(packet.totalPoints).toBe(15);
    expect(shouldShowMaterialHeading(packet)).toBe(false);
  });

  it("parses headings, paragraphs, lists, and inline formatting safely", () => {
    const blocks = parseReadableBlocks(
      [
        "## Overview",
        "First paragraph with **bold**, *italic*, and `v = wr`.",
        "",
        "- Point one",
        "- Point two",
        "",
        "1. Measure radius",
        "2. Time ten revolutions",
      ].join("\n")
    );

    expect(blocks).toEqual([
      { kind: "heading", level: 2, spans: [{ kind: "text", text: "Overview" }] },
      {
        kind: "paragraph",
        spans: [
          { kind: "text", text: "First paragraph with " },
          { kind: "bold", text: "bold" },
          { kind: "text", text: ", " },
          { kind: "italic", text: "italic" },
          { kind: "text", text: ", and " },
          { kind: "code", text: "v = wr" },
          { kind: "text", text: "." },
        ],
      },
      {
        kind: "unordered-list",
        items: [
          [{ kind: "text", text: "Point one" }],
          [{ kind: "text", text: "Point two" }],
        ],
      },
      {
        kind: "ordered-list",
        items: [
          [{ kind: "text", text: "Measure radius" }],
          [{ kind: "text", text: "Time ten revolutions" }],
        ],
      },
    ]);
  });

  it("neutralizes unsafe javascript: and data: links while keeping https links and plain text HTML intact", () => {
    expect(
      parseInlineSpans(
        "Use [PhET](https://phet.colorado.edu) not [bad](javascript:alert(1)) or [d](data:text/html,hi) <script>x</script>"
      )
    ).toEqual([
      { kind: "text", text: "Use " },
      { kind: "link", label: "PhET", url: "https://phet.colorado.edu" },
      { kind: "text", text: " not " },
      { kind: "text", text: "bad" },
      { kind: "text", text: " or " },
      { kind: "text", text: "d" },
      { kind: "text", text: " <script>x</script>" },
    ]);
  });

  it("scales workspace lines for short vs extended/multi-part questions", () => {
    expect(estimateWorkspaceLines("What is the SI unit of force?")).toBe(4);
    expect(
      estimateWorkspaceLines("Explain why the velocity changes even at constant speed.")
    ).toBe(6);
    expect(
      estimateWorkspaceLines(
        "What is the direction of acceleration? How would doubling the speed change the required centripetal force?"
      )
    ).toBe(7);
  });
});
