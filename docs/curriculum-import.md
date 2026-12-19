# Curriculum import

Teachers can bring a whole course into Qlass as a JSON file and place it in
several sections at once, each with its own dates. The page lives at
`/class/:id/curriculum` and is teacher-only.

Importing is deliberately conservative:

- Every unit lands as a **hidden draft** in Unit Builder (an `AgentRun` in
  `REVIEW`, with its first `UnitRevision`). Nothing is posted.
- No notifications are sent, no grades or submissions are touched, and no
  outside service is called. The file is read as text; links inside it are
  never fetched.
- Releasing a unit to students stays a separate, per-unit step in
  Classwork → Unit Builder, with the usual review gate.

## The flow

1. **Curriculum file.** Upload a `.json` file, paste it, load the sample, reuse
   an earlier import, or use *this class's saved units* (see
   [Reusing saved units](#reusing-saved-units)). The file is checked in the
   browser as you type.
2. **Sections and dates.** Pick any active classes you teach. Each section has
   a start date, a due time, and optional per-unit adjustments.
3. **Dry run.** The preview writes nothing and shows, per section and unit,
   what confirming would do.
4. **Confirm.** Saves exactly the previewed plan as hidden drafts.

## File format

`qlass.curriculum`, version `1`. Unknown fields are rejected rather than
ignored, so a typo is reported instead of silently dropped.

```json
{
  "format": "qlass.curriculum",
  "version": 1,
  "id": "physics-2026-27",
  "title": "Physics 2026-27",
  "description": "Optional note for teachers.",
  "units": [
    {
      "key": "kinematics",
      "title": "Kinematics",
      "startOffsetDays": 0,
      "objectives": ["Describe motion with position-time graphs."],
      "lessons": [{ "title": "Position", "summary": "Where an object is." }],
      "material": { "title": "Reading: Motion", "body": "Plain text or markdown." },
      "assignments": [
        {
          "key": "graphing",
          "title": "Graphing motion",
          "instructions": "Student-facing instructions.",
          "points": 20,
          "questions": ["Sketch the graph for a cart at rest."],
          "dueOffsetDays": 3
        }
      ]
    }
  ]
}
```

The importer's **Load the sample** and **Download the sample** buttons give a
complete, valid file (`SAMPLE_CURRICULUM` in `src/lib/curriculum.ts`).

### Document

| Field | Required | Notes |
| --- | --- | --- |
| `format` | yes | Always `"qlass.curriculum"`. |
| `version` | yes | Always `1`. A newer number is refused with a clear message. |
| `id` | yes | Stable key for this curriculum. See [Keys](#keys). |
| `title` | yes | Up to 200 characters. |
| `description` | no | Up to 2000 characters. Not shown to students. |
| `units` | yes | 1 to 40 units. |

### Unit

| Field | Required | Notes |
| --- | --- | --- |
| `key` | yes | Stable key, unique within the file. |
| `title` | yes | Up to 200 characters. |
| `startOffsetDays` | no | Whole days (0-400) after the section's start date that the unit begins. |
| `objectives` | no | Up to 12 strings. |
| `lessons` | no | Up to 20 `{ "title", "summary" }` pairs. |
| `material` | yes | `{ "title", "body" }`: the unit's reading. |
| `assignments` | yes | 1 to 8 assignments. |

When a unit has at least one objective **and** one lesson, they become the
unit's outline and its title names the Classwork topic on release. Without
both, the outline is left empty and the topic takes the material's title.

### Assignment

| Field | Required | Notes |
| --- | --- | --- |
| `key` | no | Unique within the unit. Defaults to its position: `a1`, `a2`, ... |
| `title` | yes | |
| `instructions` | yes | Student-facing. |
| `points` | yes | Whole number, 0 to 1000. |
| `questions` | yes | 1 to 8 strings. |
| `dueOffsetDays` | no | Whole days (0-400) after the unit starts. |
| `dueDate` | no | Absolute ISO 8601 date and time with a zone, e.g. `2027-01-15T23:59:00-05:00`. |

### Keys

`id`, unit `key` and assignment `key` use lowercase letters, digits, `.`, `-`
and `_`, start with a letter or digit, and are at most 64 characters.

Keys are what make importing repeatable. A unit is identified in a class by
**curriculum `id` + unit `key`**, so:

- keep them the same between versions of a file and re-importing updates the
  drafts you already have instead of adding copies;
- change a unit's `key` and it is treated as a new unit;
- if you rely on positional assignment keys, do not reorder assignments while
  per-assignment overrides are in use.

Two different files that share an `id` are treated as the same curriculum.

### Limits

A file may be up to 400,000 characters and 40 units. One request may place
into at most 12 sections.

## Dates

Each section supplies a **start date** and a **due time** (default 23:59), in
the teacher's own time zone. A due date is resolved per assignment, first
match wins:

1. the section's **override** for that assignment (a date, or "no due date");
2. `dueOffsetDays`, counted from the unit's start. The unit's start is the
   section's override for that unit, or else the section start date plus
   `startOffsetDays`;
3. the file's absolute `dueDate`;
4. no due date.

Offsets are calendar days; weekends and holidays are not skipped. If a file
uses `dueOffsetDays` but the section has no start date (or the unit has no
`startOffsetDays` and no override), those dates are left unset and the
preview says so. Daylight saving is handled for the day in question.

The resolved date is stored on the assignment draft as `dueDate`, an ISO UTC
string. Edit or clear the date in Unit Builder before release. Releasing the saved version carries the date through to Classwork.

## What the preview tells you

| Label | Meaning | Written on confirm |
| --- | --- | --- |
| New hidden draft | The unit is not in this section yet. | A new run and its first revision. |
| New revision | Placed before, untouched since, and the file or dates changed. | A new revision on the same run. |
| Already in place | Placed before with identical content. | Nothing. |
| Keeps your edits | Placed before and edited in Unit Builder since. | Nothing. |
| Already released | Placed before and released to students. | Nothing. |
| Skipped | Left out by a section adjustment. | Nothing. |
| Source section | The saved units came from this section. | Nothing. |

Confirming twice, double-clicking, or retrying after a dropped connection
never duplicates a unit. To pick up a changed file for a draft you have
edited, re-import under a new unit `key`, or copy the change by hand.

## Reusing saved units

**Use this class's saved units** turns the class's existing Unit Builder units
(hidden drafts and released ones) into a curriculum file in the editor. Choose
other sections and confirm to copy them across. The source section is listed
as *Source section* and is never written to.

Absolute due dates saved on those units are carried over as-is; adjust them
per section before confirming. Up to 40 units are included, oldest first.

**Placed before** lists your own earlier uploads so a curriculum can be placed
in another section later without finding the file again.

## API

All routes require a signed-in teacher (`OWNER` or `TEACHER`) of the class in
the path, and answer `401` or `403` otherwise.

| Route | Purpose |
| --- | --- |
| `GET /api/classes/:id/curriculum` | `{ targets, imports, limits }`: active classes the caller teaches (`current` marks this one) and their own earlier uploads. |
| `POST /api/classes/:id/curriculum/preview` | Dry run. Body `{ document, timeZone, targets }`. Returns `{ plan }`. Writes nothing. |
| `POST /api/classes/:id/curriculum/confirm` | Same body plus `token` from the plan. Returns `{ result }`. |
| `GET /api/classes/:id/curriculum/saved` | `{ document }` built from this class's saved units, or `404`. |
| `GET /api/classes/:id/curriculum/imports/:importId` | `{ document }` for one of the caller's own uploads, or `404`. |

Request body:

```json
{
  "document": { "format": "qlass.curriculum", "version": 1, "...": "..." },
  "timeZone": "America/New_York",
  "targets": [
    {
      "classId": "…",
      "startDate": "2027-01-04",
      "dueTime": "08:00",
      "units": {
        "kinematics": {
          "skip": false,
          "startDate": "2027-01-11",
          "due": { "graphing": "2027-01-20T13:00:00Z", "a2": null }
        }
      }
    }
  ]
}
```

- Every `classId` must be an active class the caller teaches. If any is not,
  the whole request is refused with `403` and one generic message.
- Overrides that name a unit or assignment the file does not have are a `400`.
- `confirm` recomputes the plan and compares it with `token`. If anything the
  plan covers has changed, it answers `409` and writes nothing.
- Each section is written in one transaction. If a section loses a race with
  another request it comes back with `status: "conflict"` and nothing written
  for it; other sections still complete. Previewing and confirming again
  finishes the job.
- Errors: `400` (with `issues: [{ path, message }]`), `403`, `409`, `413`
  (body too large), `429` (60 previews or 10 confirms a minute per teacher).

## Data

Two tables, added by `prisma/migrations/20261219020000_curriculum`:

- `CurriculumImport`: the uploaded document, one row per teacher and content
  hash. Created on the first confirm that writes something.
- `CurriculumPlacement`: one row per class, curriculum `id` and unit `key`,
  pointing at the Unit Builder run. The unique key on those three columns is
  what makes confirm idempotent.

Placed runs use `kind = "MANUAL_UNIT"` (the content is teacher-supplied, so
released posts are not marked AI-generated) and carry
`input.curriculum = { id, title, unitKey, importId }`.

## Known limits

- The two tables hold plain ids with no foreign keys into `Class`, `User` or
  `AgentRun`. Rows are not removed when a class or account is deleted, and a
  teacher's uploads are not yet part of account export or deletion.
- The importer only writes `dueDate` to the draft. It becomes a real due date
  when the unit is released from Unit Builder, where it can still be edited.
- Unit Builder's saved-units list shows the 20 most recent units, so a large
  import fills it.
- Offsets do not skip weekends, holidays or a school calendar.
- Rate limits are per server instance.
