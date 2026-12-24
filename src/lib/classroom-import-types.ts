/** Shapes and wording shared by the import API and its page. No server code. */

export type ImportOptions = {
  importStudents: boolean;
  importAnnouncements: boolean;
  importCoursework: boolean;
  importSubmissions: boolean;
  importGrades: boolean;
  importAttachments: boolean;
};

export const DEFAULT_OPTIONS: ImportOptions = {
  importStudents: true,
  importAnnouncements: true,
  importCoursework: true,
  importSubmissions: true,
  importGrades: true,
  importAttachments: true,
};

export const COUNT_KINDS = [
  "topics",
  "teachers",
  "students",
  "assignments",
  "announcements",
  "submissions",
  "grades",
  "attachments",
] as const;
export type CountKind = (typeof COUNT_KINDS)[number];

export type Tally = { created: number; updated: number; skipped: number; failed: number };
export type ImportCounts = Record<CountKind, Tally>;

export function emptyImportCounts(): ImportCounts {
  return Object.fromEntries(
    COUNT_KINDS.map((kind) => [kind, { created: 0, updated: 0, skipped: 0, failed: 0 }])
  ) as ImportCounts;
}

/** One course in the dry run. `token` is null when there is nothing to confirm. */
export type CoursePreview = {
  courseId: string;
  name: string;
  section: string | null;
  action: "create" | "update" | "blocked" | "unreadable";
  classId: string | null;
  counts: ImportCounts;
  /** People about to get teacher access. Shown to the importer, never saved. */
  newTeachers: string[];
  warnings: string[];
  reason: string | null;
  token: string | null;
};

export type CourseStatus = "PENDING" | "RUNNING" | "DONE" | "PARTIAL" | "FAILED" | "STALE" | "BLOCKED";
export type RunStatus = "RUNNING" | "DONE" | "PARTIAL" | "FAILED";
export type ItemOutcome = "PENDING" | "CREATED" | "SKIPPED" | "FAILED";
export type ItemKind =
  | "PERSON"
  | "ASSIGNMENT"
  | "ANNOUNCEMENT"
  | "SUBMISSION_LIST"
  | "SUBMISSION"
  | "ATTACHMENT";

export type ImportLogItem = {
  id: string;
  kind: ItemKind;
  label: string;
  outcome: ItemOutcome;
  reason: string | null;
};

export type ImportLogCourse = {
  id: string;
  name: string;
  classId: string | null;
  itemsOnly: boolean;
  status: CourseStatus;
  counts: ImportCounts | null;
  reason: string | null;
  retried: boolean;
  items: ImportLogItem[];
  /** Outcomes left out of `items` because the list is capped. */
  moreItems: number;
};

export type ImportLog = {
  id: string;
  status: RunStatus;
  retryOfId: string | null;
  createdAt: string;
  finishedAt: string | null;
  canRetry: boolean;
  courses: ImportLogCourse[];
};

export type ImportLogSummary = Omit<ImportLog, "courses"> & {
  courses: { name: string; status: CourseStatus }[];
};
