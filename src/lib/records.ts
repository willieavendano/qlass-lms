/**
 * School records: pure domain rules (validation, external IDs, status rules,
 * safe views, audit diffs). No database access here; see records-service.ts.
 *
 * Model: one school per deployment. A Person is the record subject and is
 * decoupled from login. A person may hold a student record, a staff record,
 * or both. Records are never deleted: they are deactivated by a dated status
 * change, and every change is audited with sensitive values redacted.
 *
 * Safe to import from client components (no Node-only APIs).
 */
import { z } from "zod";

export const STUDENT_STATUSES = [
  "ACTIVE",
  "INACTIVE",
  "WITHDRAWN",
  "TRANSFERRED",
  "GRADUATED",
] as const;
export const STAFF_STATUSES = ["ACTIVE", "ON_LEAVE", "INACTIVE", "SEPARATED"] as const;

export type StudentStatus = (typeof STUDENT_STATUSES)[number];
export type StaffStatus = (typeof STAFF_STATUSES)[number];
export type RecordKind = "STUDENT" | "STAFF";

/** Statuses in which the person is still part of the school. */
export const CURRENT_STATUSES: ReadonlySet<string> = new Set(["ACTIVE", "ON_LEAVE"]);

/** Fields that never appear in the directory view or in audit values. */
export const SENSITIVE_PERSON_FIELDS = ["dateOfBirth", "email", "phone", "notes"] as const;

// ---------------------------------------------------------------------------
// External identifiers
// ---------------------------------------------------------------------------

const EXTERNAL_ID_RE = /^[A-Z0-9][A-Z0-9-]{1,39}$/;
// Crockford base32 without ambiguous letters (I, L, O, U).
const ID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Trim and upper-case an external ID so "s-001 " and "S-001" collide. */
export function normalizeExternalId(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidExternalId(id: string): boolean {
  return EXTERNAL_ID_RE.test(id);
}

/** Generate an external ID such as "S-7K2M9QXA" or "E-…". */
export function generateExternalId(
  prefix: "S" | "E",
  bytes: Uint8Array = globalThis.crypto.getRandomValues(new Uint8Array(8))
): string {
  let out = "";
  for (let i = 0; i < 8; i++) out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  return `${prefix}-${out}`;
}

const externalId = z
  .string()
  .transform(normalizeExternalId)
  .refine(isValidExternalId, {
    message: "Use 2-40 letters, digits or hyphens, starting with a letter or digit",
  });

// ---------------------------------------------------------------------------
// Dates (calendar dates, no time zone): "YYYY-MM-DD" <-> UTC midnight Date.
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseDateOnly(value: string): Date | null {
  if (!DATE_RE.test(value)) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return null;
  return d;
}

export function formatDateOnly(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

export function todayDateOnly(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

const dateOnly = z.string().refine((v) => parseDateOnly(v) !== null, {
  message: "Use a calendar date (YYYY-MM-DD)",
});

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

const name = z.string().trim().min(1, "Required").max(100);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

const personFields = {
  givenName: name,
  familyName: name,
  preferredName: optionalText(100),
  dateOfBirth: dateOnly.nullable().optional(),
  email: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v.toLowerCase()))
    .pipe(z.string().email().max(254).nullable())
    .nullable()
    .optional(),
  phone: optionalText(40),
  notes: optionalText(4000),
  /** Link a login account by its email. Null unlinks. */
  accountEmail: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v.toLowerCase()))
    .pipe(z.string().email().nullable())
    .nullable()
    .optional(),
};

const studentCreate = z
  .object({
    studentNumber: externalId.optional(),
    gradeLevel: optionalText(20),
    enrolledOn: dateOnly.optional(),
  })
  .strict();

const staffCreate = z
  .object({
    employeeNumber: externalId.optional(),
    jobTitle: optionalText(100),
    department: optionalText(100),
    hiredOn: dateOnly.optional(),
  })
  .strict();

export const createPersonSchema = z
  .object({
    ...personFields,
    student: studentCreate.optional(),
    staff: staffCreate.optional(),
  })
  .strict()
  .refine((d) => d.student || d.staff, {
    message: "Add a student record, a staff record, or both",
    path: ["student"],
  });
export type CreatePersonInput = z.infer<typeof createPersonSchema>;

// External IDs are deliberately absent from the edit schemas: they are stable.
const studentEdit = z
  .object({ gradeLevel: optionalText(20), enrolledOn: dateOnly.optional() })
  .strict();
const staffEdit = z
  .object({
    jobTitle: optionalText(100),
    department: optionalText(100),
    hiredOn: dateOnly.optional(),
  })
  .strict();

export const updatePersonSchema = z
  .object({
    givenName: name.optional(),
    familyName: name.optional(),
    preferredName: personFields.preferredName,
    dateOfBirth: personFields.dateOfBirth,
    email: personFields.email,
    phone: personFields.phone,
    notes: personFields.notes,
    accountEmail: personFields.accountEmail,
    student: studentEdit.optional(),
    staff: staffEdit.optional(),
    /** Add a role the person does not hold yet (dual student/staff). */
    addStudent: studentCreate.optional(),
    addStaff: staffCreate.optional(),
  })
  .strict()
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: "Nothing to change",
  });
export type UpdatePersonInput = z.infer<typeof updatePersonSchema>;

export const statusChangeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("STUDENT"),
      status: z.enum(STUDENT_STATUSES),
      effectiveOn: dateOnly,
      reason: optionalText(500),
    })
    .strict(),
  z
    .object({
      kind: z.literal("STAFF"),
      status: z.enum(STAFF_STATUSES),
      effectiveOn: dateOnly,
      reason: optionalText(500),
    })
    .strict(),
]);
export type StatusChangeInput = z.infer<typeof statusChangeSchema>;

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(["all", "student", "staff"]).default("all"),
  state: z.enum(["current", "former", "all"]).default("current"),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

// ---------------------------------------------------------------------------
// Status rules
// ---------------------------------------------------------------------------

/** Statuses that mean the record no longer belongs to the school. */
export function isCurrentStatus(status: string): boolean {
  return CURRENT_STATUSES.has(status);
}

/**
 * Validate a dated status change. History stays ordered: a change may not be
 * dated before the record's current status took effect, and may not be dated
 * in the future (scheduled changes are out of scope for this slice).
 */
export function checkStatusChange(
  current: { status: string; statusEffectiveOn: Date },
  next: { status: string; effectiveOn: string },
  today = todayDateOnly()
): string | null {
  if (current.status === next.status) return "The record already has this status";
  const effective = parseDateOnly(next.effectiveOn);
  if (!effective) return "Invalid effective date";
  if (next.effectiveOn > today) return "Effective date cannot be in the future";
  if (effective < current.statusEffectiveOn) {
    return `Effective date cannot be before the current status took effect (${formatDateOnly(
      current.statusEffectiveOn
    )})`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export type PersonRow = {
  id: string;
  givenName: string;
  familyName: string;
  preferredName: string | null;
  dateOfBirth: Date | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  userId: string | null;
  createdAt: Date;
  updatedAt: Date;
  student: {
    id: string;
    studentNumber: string;
    gradeLevel: string | null;
    enrolledOn: Date;
    status: string;
    statusEffectiveOn: Date;
  } | null;
  staff: {
    id: string;
    employeeNumber: string;
    jobTitle: string | null;
    department: string | null;
    hiredOn: Date;
    status: string;
    statusEffectiveOn: Date;
  } | null;
};

export function displayName(p: Pick<PersonRow, "givenName" | "familyName" | "preferredName">) {
  const first = p.preferredName || p.givenName;
  return `${first} ${p.familyName}`.trim();
}

/**
 * Directory view: what a list or search shows. No date of birth, contact
 * details, notes or account link.
 */
export function toDirectoryView(p: PersonRow) {
  return {
    id: p.id,
    displayName: displayName(p),
    familyName: p.familyName,
    student: p.student && {
      studentNumber: p.student.studentNumber,
      gradeLevel: p.student.gradeLevel,
      status: p.student.status,
      current: isCurrentStatus(p.student.status),
    },
    staff: p.staff && {
      employeeNumber: p.staff.employeeNumber,
      jobTitle: p.staff.jobTitle,
      department: p.staff.department,
      status: p.staff.status,
      current: isCurrentStatus(p.staff.status),
    },
  };
}
export type DirectoryView = ReturnType<typeof toDirectoryView>;

/** Full admin detail view. Dates are serialized as YYYY-MM-DD. */
export function toDetailView(p: PersonRow, account?: { email: string } | null) {
  return {
    id: p.id,
    displayName: displayName(p),
    givenName: p.givenName,
    familyName: p.familyName,
    preferredName: p.preferredName,
    dateOfBirth: formatDateOnly(p.dateOfBirth),
    email: p.email,
    phone: p.phone,
    notes: p.notes,
    account: p.userId ? { userId: p.userId, email: account?.email ?? null } : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    student: p.student && {
      id: p.student.id,
      studentNumber: p.student.studentNumber,
      gradeLevel: p.student.gradeLevel,
      enrolledOn: formatDateOnly(p.student.enrolledOn),
      status: p.student.status,
      statusEffectiveOn: formatDateOnly(p.student.statusEffectiveOn),
      current: isCurrentStatus(p.student.status),
    },
    staff: p.staff && {
      id: p.staff.id,
      employeeNumber: p.staff.employeeNumber,
      jobTitle: p.staff.jobTitle,
      department: p.staff.department,
      hiredOn: formatDateOnly(p.staff.hiredOn),
      status: p.staff.status,
      statusEffectiveOn: formatDateOnly(p.staff.statusEffectiveOn),
      current: isCurrentStatus(p.staff.status),
    },
  };
}
export type DetailView = ReturnType<typeof toDetailView>;

// ---------------------------------------------------------------------------
// Audit diffs
// ---------------------------------------------------------------------------

export type FieldChange = { field: string; before?: unknown; after?: unknown; redacted?: true };

const SENSITIVE = new Set<string>(SENSITIVE_PERSON_FIELDS);

function comparable(v: unknown): unknown {
  if (v instanceof Date) return formatDateOnly(v);
  return v === undefined ? null : v;
}

/**
 * Diff the given fields. Sensitive fields record that they changed but never
 * their values, so the audit log is not a second copy of protected data.
 */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  prefix = ""
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const key of Object.keys(after)) {
    if (after[key] === undefined) continue;
    const a = comparable(before[key]);
    const b = comparable(after[key]);
    if (a === b) continue;
    const field = prefix + key;
    changes.push(SENSITIVE.has(key) ? { field, redacted: true } : { field, before: a, after: b });
  }
  return changes;
}

/** Build a case-insensitive search filter for names and external IDs. */
export function searchTerms(q: string | undefined): string[] {
  return (q ?? "")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 5);
}
