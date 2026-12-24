import type { Gradebook } from "@/lib/gradebook-service";

/**
 * Pure gradebook CSV shaping — kept DB-agnostic so it can be unit tested
 * without a database. The route layer (`/api/classes/[id]/grades/export`)
 * queries Prisma and feeds plain objects in here.
 */

export type GradebookStudent = {
  id: string;
  name: string | null;
  email: string | null;
};

export type GradebookAssignment = {
  id: string;
  title: string;
  points: number | null;
};

export type GradebookGrade = {
  points: number;
  /** Max for this grade; null when neither the grade nor assignment set one. */
  max: number | null;
};

/** Columns placed after the original ones; rows are keyed by student id. */
export type ExtraColumns = { header: string[]; rows: Map<string, string[]> };

/** grades[assignmentId][studentId] -> grade, present only when graded. */
export type GradeLookup = Map<string, Map<string, GradebookGrade>>;

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  // A spreadsheet runs text that starts with one of these as a formula, and
  // students choose their own names. Real numbers are left alone.
  const s = typeof value === "string" && /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(csvCell).join(",");
}

/**
 * Build a students(rows) × assignments(columns) CSV. The "Overall %" is a
 * running average over only the assignments a student has actually been graded
 * on — not the full term — so it's meaningful mid-semester.
 */
export function buildGradebookCsv(
  students: GradebookStudent[],
  assignments: GradebookAssignment[],
  grades: GradeLookup,
  extra: ExtraColumns = { header: [], rows: new Map() }
): string {
  const header = [
    "Student",
    "Email",
    ...assignments.map(
      (a) => `${a.title}${a.points != null ? ` (/${a.points})` : ""}`
    ),
    "Points Earned",
    "Points Possible",
    "Overall %",
    ...extra.header,
  ];

  const rows = students.map((student) => {
    const cells: Array<string | number | null> = [
      student.name ?? "",
      student.email ?? "",
    ];
    let earned = 0;
    let possible = 0;
    for (const assignment of assignments) {
      const grade = grades.get(assignment.id)?.get(student.id);
      if (grade) {
        cells.push(grade.points);
        earned += grade.points;
        if (grade.max !== null) possible += grade.max;
      } else {
        cells.push(""); // not yet graded / not submitted
      }
    }
    const overall =
      possible > 0 ? `${((earned / possible) * 100).toFixed(1)}%` : "";
    cells.push(Number(earned.toFixed(2)), Number(possible.toFixed(2)), overall);
    cells.push(...(extra.rows.get(student.id) ?? extra.header.map(() => "")));
    return cells;
  });

  return [csvRow(header), ...rows.map(csvRow)].join("\r\n") + "\r\n";
}

/**
 * The policy-based columns. They come from the same result as the teacher
 * grid and hold returned scores only: an unreturned score is named in the
 * notes, never shown.
 */
export function calculatedColumns({ policy, items, students }: Gradebook): ExtraColumns {
  const standalone = items.filter((item) => !item.assignmentId);
  const categories = policy.rules.categories;
  const titles = new Map(items.map((item) => [item.id, item.title]));
  return {
    header: [
      ...standalone.map((i) => `${i.title}${i.maxPoints != null ? ` (/${i.maxPoints})` : ""}`),
      ...categories.map((c) => `${c.name} % (weight ${c.weight})`),
      "Calculated %",
      "Calculation notes",
      "Policy version",
    ],
    rows: new Map(students.map((student) => {
      const cells = new Map(student.cells.map((cell) => [cell.itemId, cell]));
      const named = (label: string, test: (cell: (typeof student.cells)[number]) => boolean) => {
        const matches = student.cells.filter(test).map((cell) => titles.get(cell.itemId));
        return matches.length ? [`${label}: ${matches.join(", ")}`] : [];
      };
      const notes = [
        ...(student.withheld.includes("OVERDUE_WORK") ? ["Withheld for overdue work"] : []),
        ...(student.withheld.includes("EMPTY_CATEGORY") ? ["Withheld for an empty category"] : []),
        ...named("Missing", (c) => c.state === "MISSING"),
        ...named("Not graded", (c) => c.state === "NOT_GRADED"),
        ...named("Not returned", (c) => c.state === "NOT_RETURNED"),
        ...named("Excused", (c) => c.state === "EXCUSED"),
        ...named("Excluded", (c) => c.state === "EXCLUDED"),
        ...named("No maximum", (c) => c.notes.includes("MISSING_MAXIMUM")),
        ...named("No category", (c) => c.notes.includes("UNCATEGORIZED")),
        ...named("Above maximum", (c) => c.notes.includes("ABOVE_MAXIMUM")),
        ...named("Late deduction", (c) => c.notes.includes("LATE_PENALTY")),
        ...named("Extra credit not counted", (c) => c.notes.includes("EXTRA_CREDIT_NOT_COUNTED")),
      ];
      const percent = (value: string | null | undefined) => (value ? `${value}%` : "");
      return [student.id, [
        ...standalone.map((item) => String(cells.get(item.id)?.points ?? "")),
        ...categories.map((c) => percent(student.categories.find((r) => r.key === c.key)?.percent)),
        percent(student.overall),
        notes.join("; "),
        policy.version ? String(policy.version) : "Default",
      ]];
    })),
  };
}
