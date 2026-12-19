# Student & employee records

An admin-only slice of SchoolOS for keeping school records: who is a student,
who is on staff, since when, and who changed what. It lives at `/admin/records`.

## Model

- **One school per deployment.** There is no school or tenant column.
- **A `Person` is not a login.** Records exist whether or not the person has an
  account. `Person.userId` can link one account (by its email in the UI). It is a
  plain unique column with no foreign key, so removing an account leaves the
  record intact and the UI shows "account removed".
- **Dual roles.** A person can have a `StudentRecord`, a `StaffRecord`, or both
  (a student who works in the library, an alumna on staff). Either can be added
  to an existing person later.
- **Stable external IDs.** `studentNumber` and `employeeNumber` are unique,
  normalized to upper case, 2–40 letters, digits or hyphens. Leave one blank and
  the server generates one (`S-XXXXXXXX` / `E-XXXXXXXX`). They cannot be changed
  through the API once set, so other systems can key on them.
- **Dated status.** Students: `ACTIVE`, `INACTIVE`, `WITHDRAWN`, `TRANSFERRED`,
  `GRADUATED`. Staff: `ACTIVE`, `ON_LEAVE`, `INACTIVE`, `SEPARATED`. Each record
  holds its current status and the date it took effect; every change appends a
  `RecordStatusChange` row (including the initial enrollment or hire). `ACTIVE`
  and `ON_LEAVE` count as "current"; everything else is "former".
- **Deactivate, don't delete.** There is no delete. Deactivation is a status
  change with an effective date and optional reason, and can be reversed by
  another status change. The foreign keys from records to `Person` are
  `ON DELETE RESTRICT`.
- **Audit.** Every create, edit, account link and status change writes a
  `RecordAuditEvent` in the same transaction as the change. Each event lists the
  fields that changed with before and after values, except for sensitive
  fields (`dateOfBirth`, `email`, `phone`, `notes`), which are logged as
  changed without their values, so the audit log is not a second copy of
  protected data.

## Safe views

- **Directory view** (list and search): display name, external IDs, grade or job
  title, status. No date of birth, contact details, notes or account link.
- **Detail view** (one record's page): everything, plus status history and the
  last 100 audit events, with the acting admin's name.

Search matches name parts (case-insensitive) and partial external IDs. Lists
return at most 200 rows and say when they are truncated.

## Rules for status changes

- The new status must differ from the current one.
- The effective date may not be in the future (scheduled changes are not
  supported yet) and may not be earlier than the date the current status took
  effect, so history stays in order.
- The update is conditioned on the status read in the same transaction; if
  another admin changed it first, the request returns 409 and asks for a refresh.

## API

All routes call `requireAdmin()` and return 401/403 through
`authErrorResponse()`. Bodies are validated with zod and unknown fields are
rejected (400). Conflicts on IDs or account links return 409.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/records?q=&kind=all\|student\|staff&state=current\|former\|all` | Directory search (`{ people, truncated }`) |
| POST | `/api/admin/records` | Create a person with `student`, `staff`, or both |
| GET | `/api/admin/records/:id` | Detail, `statusHistory`, `audit` |
| PATCH | `/api/admin/records/:id` | Edit profile fields, `student`/`staff` fields, `accountEmail` (null unlinks), or add a role with `addStudent`/`addStaff` |
| POST | `/api/admin/records/:id/status` | `{ kind: "STUDENT"\|"STAFF", status, effectiveOn: "YYYY-MM-DD", reason? }` |

Dates are calendar dates (`YYYY-MM-DD`) stored as Postgres `DATE`.

## Code

- `src/lib/records.ts`: schemas, ID rules, status rules, views, audit diffs.
  No Node-only APIs, so the pages import its constants.
- `src/lib/records-service.ts`: Prisma reads and transactional writes.
- `src/app/api/admin/records/**`: thin route handlers.
- `src/app/admin/records/**`: list/search/create page and record detail page.
- Migration: `prisma/migrations/20261219040000_school_records` (additive only).

## Not in this slice

- Guardians/contacts, addresses, demographics, enrollment in sections or
  classes, and linking records to `ClassMembership`.
- CSV import/export and SIS sync.
- Scheduled (future-dated) status changes.
- Field-level permissions for non-admin roles (registrar, HR). Everything here
  is admin-only.
- Retention rules and erasure requests for former people's records.
