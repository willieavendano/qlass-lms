/**
 * School records: database operations. Every write runs in one transaction
 * with its audit event, so a record never changes without a trail.
 * Callers (admin API routes) must already have passed requireAdmin().
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  STAFF_STATUSES,
  STUDENT_STATUSES,
  isCurrentStatus,
  type CreatePersonInput,
  type FieldChange,
  type ListQuery,
  type PersonRow,
  type StatusChangeInput,
  type UpdatePersonInput,
  checkStatusChange,
  diffFields,
  generateExternalId,
  parseDateOnly,
  searchTerms,
  toDetailView,
  toDirectoryView,
  todayDateOnly,
} from "@/lib/records";

type Tx = Prisma.TransactionClient;

export class RecordError extends Error {
  constructor(public status: 400 | 404 | 409, message: string) {
    super(message);
  }
}

const PERSON_INCLUDE = { student: true, staff: true } as const;


function date(value: string | undefined, fallback: string): Date {
  return parseDateOnly(value ?? fallback)!;
}

function nullableDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  return value === null ? null : parseDateOnly(value);
}

/** Map unique-constraint violations to a 409 the admin can act on. */
function conflict(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    const target = String((e.meta?.target as string[] | string | undefined) ?? "");
    if (target.includes("studentNumber")) throw new RecordError(409, "That student ID is already in use");
    if (target.includes("employeeNumber")) throw new RecordError(409, "That employee ID is already in use");
    if (target.includes("userId")) throw new RecordError(409, "That account is already linked to another record");
    if (target.includes("personId")) throw new RecordError(409, "This person already has that record");
    throw new RecordError(409, "A record with these details already exists");
  }
  throw e;
}

async function resolveAccount(tx: Tx, email: string | null | undefined) {
  if (email === undefined) return undefined;
  if (email === null) return null;
  const user = await tx.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new RecordError(400, "No account has that email");
  return user.id;
}

function audit(tx: Tx, personId: string, actorId: string, action: string, changes: FieldChange[] | object) {
  return tx.recordAuditEvent.create({
    data: { personId, actorId, action, changes: changes as Prisma.InputJsonValue },
  });
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

function stateFilter(rel: "student" | "staff", state: ListQuery["state"]): Prisma.PersonWhereInput {
  if (state === "all") return { [rel]: { isNot: null } };
  const matches = (status: string) => isCurrentStatus(status) === (state === "current");
  return rel === "student"
    ? { student: { is: { status: { in: STUDENT_STATUSES.filter(matches) } } } }
    : { staff: { is: { status: { in: STAFF_STATUSES.filter(matches) } } } };
}

export function buildListWhere(query: ListQuery): Prisma.PersonWhereInput {
  const and: Prisma.PersonWhereInput[] = [];
  if (query.kind === "student") and.push(stateFilter("student", query.state));
  else if (query.kind === "staff") and.push(stateFilter("staff", query.state));
  else if (query.state === "current") {
    and.push({ OR: [stateFilter("student", "current"), stateFilter("staff", "current")] });
  } else if (query.state === "former") {
    // Former = holds at least one record and no current one.
    and.push({ OR: [{ student: { isNot: null } }, { staff: { isNot: null } }] });
    and.push({ NOT: stateFilter("student", "current") });
    and.push({ NOT: stateFilter("staff", "current") });
  }
  for (const term of searchTerms(query.q)) {
    const text = { contains: term, mode: "insensitive" as const };
    const id = { contains: term.toUpperCase() };
    and.push({
      OR: [
        { givenName: text },
        { familyName: text },
        { preferredName: text },
        { student: { is: { studentNumber: id } } },
        { staff: { is: { employeeNumber: id } } },
      ],
    });
  }
  return and.length ? { AND: and } : {};
}

export const LIST_LIMIT = 200;

export async function listPeople(query: ListQuery) {
  const rows = await prisma.person.findMany({
    where: buildListWhere(query),
    include: PERSON_INCLUDE,
    orderBy: [{ familyName: "asc" }, { givenName: "asc" }],
    take: LIST_LIMIT + 1,
  });
  return {
    people: rows.slice(0, LIST_LIMIT).map((r) => toDirectoryView(r as PersonRow)),
    truncated: rows.length > LIST_LIMIT,
  };
}

export async function getPerson(id: string) {
  const row = await prisma.person.findUnique({ where: { id }, include: PERSON_INCLUDE });
  if (!row) throw new RecordError(404, "Record not found");
  const [history, events, account] = await Promise.all([
    prisma.recordStatusChange.findMany({
      where: { personId: id },
      orderBy: [{ effectiveOn: "desc" }, { createdAt: "desc" }],
    }),
    prisma.recordAuditEvent.findMany({
      where: { personId: id },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    row.userId
      ? prisma.user.findUnique({ where: { id: row.userId }, select: { email: true } })
      : null,
  ]);
  const actorIds = Array.from(new Set([...history, ...events].map((e) => e.actorId)));
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true, email: true },
      })
    : [];
  const actorName = new Map(actors.map((a) => [a.id, a.name || a.email]));
  const who = (actorId: string) => actorName.get(actorId) ?? "Removed account";
  return {
    person: toDetailView(row as PersonRow, account),
    statusHistory: history.map((h) => ({
      id: h.id,
      kind: h.recordKind,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      effectiveOn: h.effectiveOn.toISOString().slice(0, 10),
      reason: h.reason,
      actor: who(h.actorId),
      recordedAt: h.createdAt.toISOString(),
    })),
    audit: events.map((e) => ({
      id: e.id,
      action: e.action,
      changes: e.changes,
      actor: who(e.actorId),
      at: e.createdAt.toISOString(),
    })),
  };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

async function addStudent(
  tx: Tx,
  personId: string,
  actorId: string,
  input: NonNullable<CreatePersonInput["student"]>,
  today: string
) {
  if (input.enrolledOn && input.enrolledOn > today) throw new RecordError(400, "Enrollment cannot start in the future");
  const enrolledOn = date(input.enrolledOn, today);
  const record = await tx.studentRecord.create({
    data: {
      personId,
      studentNumber: input.studentNumber ?? generateExternalId("S"),
      gradeLevel: input.gradeLevel ?? null,
      enrolledOn,
      status: "ACTIVE",
      statusEffectiveOn: enrolledOn,
    },
  });
  await tx.recordStatusChange.create({
    data: {
      personId,
      recordKind: "STUDENT",
      recordId: record.id,
      fromStatus: null,
      toStatus: "ACTIVE",
      effectiveOn: enrolledOn,
      reason: "Enrolled",
      actorId,
    },
  });
  return record;
}

async function addStaff(
  tx: Tx,
  personId: string,
  actorId: string,
  input: NonNullable<CreatePersonInput["staff"]>,
  today: string
) {
  if (input.hiredOn && input.hiredOn > today) throw new RecordError(400, "Hire date cannot be in the future");
  const hiredOn = date(input.hiredOn, today);
  const record = await tx.staffRecord.create({
    data: {
      personId,
      employeeNumber: input.employeeNumber ?? generateExternalId("E"),
      jobTitle: input.jobTitle ?? null,
      department: input.department ?? null,
      hiredOn,
      status: "ACTIVE",
      statusEffectiveOn: hiredOn,
    },
  });
  await tx.recordStatusChange.create({
    data: {
      personId,
      recordKind: "STAFF",
      recordId: record.id,
      fromStatus: null,
      toStatus: "ACTIVE",
      effectiveOn: hiredOn,
      reason: "Hired",
      actorId,
    },
  });
  return record;
}

export async function createPerson(actorId: string, input: CreatePersonInput, today = todayDateOnly()) {
  if (input.dateOfBirth && input.dateOfBirth > today) throw new RecordError(400, "Birth date cannot be in the future");
  try {
    return await prisma.$transaction(async (tx) => {
      const userId = await resolveAccount(tx, input.accountEmail);
      const personData = {
        givenName: input.givenName,
        familyName: input.familyName,
        preferredName: input.preferredName ?? null,
        dateOfBirth: nullableDate(input.dateOfBirth) ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        notes: input.notes ?? null,
        userId: userId ?? null,
      };
      const person = await tx.person.create({ data: personData });
      const student = input.student ? await addStudent(tx, person.id, actorId, input.student, today) : null;
      const staff = input.staff ? await addStaff(tx, person.id, actorId, input.staff, today) : null;
      const changes = diffFields({}, personData);
      if (student) changes.push(...diffFields({}, { studentNumber: student.studentNumber, gradeLevel: student.gradeLevel, enrolledOn: student.enrolledOn }, "student."));
      if (staff) changes.push(...diffFields({}, { employeeNumber: staff.employeeNumber, jobTitle: staff.jobTitle, department: staff.department, hiredOn: staff.hiredOn }, "staff."));
      await audit(tx, person.id, actorId, "CREATE", changes);
      return { id: person.id };
    });
  } catch (e) {
    conflict(e);
  }
}

export async function updatePerson(actorId: string, id: string, input: UpdatePersonInput, today = todayDateOnly()) {
  if (input.dateOfBirth && input.dateOfBirth > today) throw new RecordError(400, "Birth date cannot be in the future");
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.person.findUnique({ where: { id }, include: PERSON_INCLUDE });
      if (!existing) throw new RecordError(404, "Record not found");
      const changes: FieldChange[] = [];

      const userId = await resolveAccount(tx, input.accountEmail);
      const personData = {
        givenName: input.givenName,
        familyName: input.familyName,
        preferredName: input.preferredName,
        dateOfBirth: nullableDate(input.dateOfBirth),
        email: input.email,
        phone: input.phone,
        notes: input.notes,
        userId,
      };
      const personChanges = diffFields(existing, personData);
      if (personChanges.length) {
        await tx.person.update({ where: { id }, data: personData });
        changes.push(...personChanges);
      }

      if (input.student) {
        if (!existing.student) throw new RecordError(400, "This person has no student record");
        const data = {
          gradeLevel: input.student.gradeLevel,
          enrolledOn: nullableDate(input.student.enrolledOn) ?? undefined,
        };
        if (data.enrolledOn && data.enrolledOn > existing.student.statusEffectiveOn) {
          throw new RecordError(400, "The start date cannot follow the current status date");
        }
        const c = diffFields(existing.student, data, "student.");
        if (c.length) {
          await tx.studentRecord.update({ where: { id: existing.student.id }, data });
          changes.push(...c);
        }
      }
      if (input.staff) {
        if (!existing.staff) throw new RecordError(400, "This person has no staff record");
        const data = {
          jobTitle: input.staff.jobTitle,
          department: input.staff.department,
          hiredOn: nullableDate(input.staff.hiredOn) ?? undefined,
        };
        if (data.hiredOn && data.hiredOn > existing.staff.statusEffectiveOn) {
          throw new RecordError(400, "The start date cannot follow the current status date");
        }
        const c = diffFields(existing.staff, data, "staff.");
        if (c.length) {
          await tx.staffRecord.update({ where: { id: existing.staff.id }, data });
          changes.push(...c);
        }
      }
      if (input.addStudent) {
        if (existing.student) throw new RecordError(409, "This person already has a student record");
        const s = await addStudent(tx, id, actorId, input.addStudent, today);
        changes.push(...diffFields({}, { studentNumber: s.studentNumber, gradeLevel: s.gradeLevel, enrolledOn: s.enrolledOn }, "student."));
      }
      if (input.addStaff) {
        if (existing.staff) throw new RecordError(409, "This person already has a staff record");
        const s = await addStaff(tx, id, actorId, input.addStaff, today);
        changes.push(...diffFields({}, { employeeNumber: s.employeeNumber, jobTitle: s.jobTitle, department: s.department, hiredOn: s.hiredOn }, "staff."));
      }

      if (changes.length) await audit(tx, id, actorId, "UPDATE", changes);
      return { id, changed: changes.length };
    });
  } catch (e) {
    conflict(e);
  }
}

/**
 * Apply a dated status change. Deactivation is a status change (INACTIVE,
 * WITHDRAWN, SEPARATED, ...); nothing is deleted. The update is conditioned
 * on the status read in this transaction, so two concurrent changes cannot
 * both apply.
 */
export async function changeStatus(actorId: string, id: string, input: StatusChangeInput, today = todayDateOnly()) {
  return prisma.$transaction(async (tx) => {
    const record =
      input.kind === "STUDENT"
        ? await tx.studentRecord.findUnique({ where: { personId: id } })
        : await tx.staffRecord.findUnique({ where: { personId: id } });
    if (!record) {
      throw new RecordError(404, input.kind === "STUDENT" ? "No student record" : "No staff record");
    }
    const problem = checkStatusChange(record, input, today);
    if (problem) throw new RecordError(400, problem);

    const effectiveOn = parseDateOnly(input.effectiveOn)!;
    const where = { id: record.id, status: record.status } as never;
    const data = { status: input.status, statusEffectiveOn: effectiveOn } as never;
    const { count } =
      input.kind === "STUDENT"
        ? await tx.studentRecord.updateMany({ where, data })
        : await tx.staffRecord.updateMany({ where, data });
    if (count !== 1) throw new RecordError(409, "This record changed. Refresh and try again.");

    await tx.recordStatusChange.create({
      data: {
        personId: id,
        recordKind: input.kind,
        recordId: record.id,
        fromStatus: record.status,
        toStatus: input.status,
        effectiveOn,
        reason: input.reason ?? null,
        actorId,
      },
    });
    const prefix = input.kind === "STUDENT" ? "student." : "staff.";
    await audit(tx, id, actorId, "STATUS", [
      { field: prefix + "status", before: record.status, after: input.status },
      { field: prefix + "statusEffectiveOn", before: record.statusEffectiveOn.toISOString().slice(0, 10), after: input.effectiveOn },
    ]);
    return { id, status: input.status };
  });
}

/** Turn a RecordError into its JSON reply; rethrow anything else. */
export function recordErrorResponse(e: unknown): Response {
  if (e instanceof RecordError) {
    return Response.json({ error: e.message }, { status: e.status });
  }
  throw e;
}
