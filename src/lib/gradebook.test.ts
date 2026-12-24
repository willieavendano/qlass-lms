import { describe, it, expect } from "vitest";
import {
  csvCell,
  buildGradebookCsv,
  calculatedColumns,
  type GradebookStudent,
  type GradebookAssignment,
  type GradeLookup,
} from "./gradebook";
import { DEFAULT_POLICY } from "./grading-policy";

describe("csvCell", () => {
  it("passes simple values through", () => {
    expect(csvCell("Ada")).toBe("Ada");
    expect(csvCell(42)).toBe("42");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("quotes and escapes commas, quotes, and newlines", () => {
    expect(csvCell("Lovelace, Ada")).toBe('"Lovelace, Ada"');
    expect(csvCell('She said "hi"')).toBe('"She said ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
  });
});

describe("csvCell and spreadsheet formulas", () => {
  it.each([
    ['=HYPERLINK("http://example.invalid/")', '"\'=HYPERLINK(""http://example.invalid/"")"'],
    ["=1+1", "'=1+1"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\t=1+1", "'\t=1+1"],
    ["\r=1+1", '"\'\r=1+1"'],
    // Text is always made safe, even a harmless name: "-Lee" and "-2+3" look alike.
    ["-Lee", "'-Lee"],
    ["+1 555 0100", "'+1 555 0100"],
  ])("defuses %j", (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });

  it("leaves numbers and ordinary text exactly as they were", () => {
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(0)).toBe("0");
    for (const text of ["Ada", "O'Neil", "Lab 1 (/10)", "85.7%", "a=b", "Anne-Marie", "7.5", ""]) {
      expect(csvCell(text)).toBe(text);
    }
  });
});

describe("buildGradebookCsv", () => {
  const students: GradebookStudent[] = [
    { id: "s1", name: "Ada Lovelace", email: "ada@example.edu" },
    { id: "s2", name: "Alan Turing", email: "alan@example.edu" },
  ];
  const assignments: GradebookAssignment[] = [
    { id: "a1", title: "Essay 1", points: 100 },
    { id: "a2", title: "Quiz, midterm", points: 20 },
  ];

  function lookup(): GradeLookup {
    const g: GradeLookup = new Map();
    g.set("a1", new Map([["s1", { points: 90, max: 100 }]])); // only Ada graded
    g.set(
      "a2",
      new Map([
        ["s1", { points: 18, max: 20 }],
        ["s2", { points: 20, max: 20 }],
      ])
    );
    return g;
  }

  it("renders a header with per-assignment max points and totals", () => {
    const csv = buildGradebookCsv(students, assignments, lookup());
    const header = csv.split("\r\n")[0];
    expect(header).toBe(
      'Student,Email,Essay 1 (/100),"Quiz, midterm (/20)",Points Earned,Points Possible,Overall %'
    );
  });

  it("computes a running overall % over only graded assignments", () => {
    const rows = buildGradebookCsv(students, assignments, lookup()).split("\r\n");
    // Ada: 90/100 + 18/20 = 108/120 = 90.0%
    expect(rows[1]).toBe("Ada Lovelace,ada@example.edu,90,18,108,120,90.0%");
    // Alan: only a2 graded -> 20/20 = 100.0%, a1 cell blank
    expect(rows[2]).toBe("Alan Turing,alan@example.edu,,20,20,20,100.0%");
  });

  it("leaves Overall % blank when a student has no grades", () => {
    const csv = buildGradebookCsv(students, assignments, new Map());
    const rows = csv.split("\r\n");
    expect(rows[1]).toBe("Ada Lovelace,ada@example.edu,,,0,0,");
    expect(rows[2]).toBe("Alan Turing,alan@example.edu,,,0,0,");
  });

  it("ends with a trailing CRLF", () => {
    expect(buildGradebookCsv(students, assignments, lookup())).toMatch(/\r\n$/);
  });
});

describe("calculated columns", () => {
  const students = [{ id: "s1", name: "Ada Lovelace", email: "ada@example.edu" }];
  const item = {
    maxPoints: 10, categoryKey: null, counts: true, visible: true, extraCredit: false, dueAt: null, issues: [],
  };
  const cell = { counted: false, notes: [], points: null, maxPoints: null, draft: null, fromSubmission: false };
  const extra = calculatedColumns({
    asOf: new Date(),
    policy: { version: 2, rules: { ...DEFAULT_POLICY, categories: [{ key: "k", name: "Lab", weight: "100" }] } },
    items: [
      { ...item, id: "a1", assignmentId: "a1", postId: "p1", title: "Essay" },
      { ...item, id: "m1", assignmentId: null, postId: null, title: "Paper test" },
    ],
    students: [{
      ...students[0], overall: "90.0", withheld: [],
      categories: [{ key: "k", name: "Lab", weight: "100", effectiveWeight: "100.0", percent: "90.0", countedItems: 1 }],
      cells: [
        { ...cell, itemId: "a1", state: "NOT_RETURNED", draft: { points: 4.25, maxPoints: 10 } },
        { ...cell, itemId: "m1", state: "SCORED", counted: true, points: "9", maxPoints: "10" },
      ],
    }],
  });

  it("follow the original columns without changing them", () => {
    const assignments = [{ id: "a1", title: "Essay", points: 10 }];
    const before = buildGradebookCsv(students, assignments, new Map()).split("\r\n");
    const after = buildGradebookCsv(students, assignments, new Map(), extra).split("\r\n");
    expect(after[0]).toBe(before[0] + ",Paper test (/10),Lab % (weight 100),Calculated %,Calculation notes,Policy version");
    expect(after[1]).toBe(before[1] + ",9,90.0%,90.0%,Not returned: Essay,2");
  });

  it("name an unreturned score without its value", () => {
    expect(JSON.stringify(Array.from(extra.rows))).not.toContain("4.25");
  });
});
