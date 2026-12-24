# Google Classroom import

Teachers and admins can copy their own Google Classroom courses into Qlass from
**Dashboard → Import**. The flow is preview, confirm, log, retry.

## What an import never does

- **Release anything.** Assignments and announcements arrive as hidden drafts,
  whatever their state in Classroom. Release assignments from Classwork and
  announcements from Stream.
- **Return a grade.** Grades arrive as private grades, including ones already
  returned in Classroom. Release the assignment, then return them.
- **Notify anyone.** No in-app notification or email is sent.
- **Take over a class.** If another teacher already imported the course, the
  import is blocked until they add you to the class as a teacher.

New students and co-teachers from the Google roster are added to the class. The
preview counts them before you confirm.

## What a re-run does

Items are matched by their Google id, never by title.

| Already in Qlass | Re-run |
| --- | --- |
| Hidden draft, unchanged in Classroom | Left alone |
| Hidden draft, changed in Classroom | Updated |
| Released post | Left alone, and no files are added to it |
| Class name, section, description, topic names | Left alone |
| Person, or their role in the class | Left alone |
| Submission typed, graded or returned in Qlass | Left alone |
| Submission not yet graded, changed in Classroom | Updated |
| Grade | Left alone |
| File | Left alone |

People are matched by Google id, then by email. A new account is always created
with the Student system role; staff access needs an admin.

## Preview and confirm

The preview reads Google and Qlass and writes nothing. Confirming sends back a
token for each course. If the course, its files, its roster or its state in
Qlass changed since, that course is reported as **Not imported** and nothing is
written for it. Submissions and grades are not part of the token, because
students hand work in all day. The log records what was actually imported.

## Log and retry

Each confirmed import is saved with per-course counts, every file's outcome, and
every other item that failed. Only the person who ran an import can see it.
Admins see their own imports, not other people's.

**Retry failed items** starts a new import:

- A course where some items failed: only those items are attempted.
- A course that failed or was interrupted: the course is imported again without
  another preview. Finished items are skipped.

Retry failed files *before* releasing an assignment. Files are never added to a
post students can already see.

An import with no progress for 10 minutes is marked as interrupted the next time
anyone opens or starts an import. Only one import per course runs at a time.

### What is stored

`ClassroomImportRun`, `ClassroomImportCourse` and `ClassroomImportItem` hold
Google ids, course and post titles, teacher file names, outcomes and reasons.
Reasons come from a fixed list. Raw errors, tokens, file contents, email
addresses, student names and student file names are never stored. Deleting the
teacher's account deletes their logs.

## API

All routes need a Teacher or Admin system role (`401`/`403` otherwise).

| Route | Purpose |
| --- | --- |
| `GET /api/import/classroom` | Courses available to import. |
| `POST /api/import/classroom/preview` | `{ courseIds, options }` → `{ courses }`. Writes nothing. |
| `POST /api/import/classroom/import` | `{ courses: [{ courseId, name, token }], options }` → `{ run }`. |
| `GET /api/import/classroom/runs` | The caller's 20 most recent imports. |
| `GET /api/import/classroom/runs/:runId` | One import, or `404` if it is not the caller's. |
| `POST /api/import/classroom/runs/:runId/retry` | Retry failures → `{ run }`, or `409` if nothing is left. |
| `PATCH /api/classes/:id/stream/:postId` | Release one hidden announcement: `{ publish: true, updatedAt }`. |

`409 { reason }` means Google Classroom must be connected again.

## Trying it without Google

Set `CLASSROOM_DEMO_MODE=true`. The sample courses use the same preview, import
and log code as Google courses. Sample courses have fixed ids, so only the first
teacher to import one on a server owns it.

## Known limits

- Imports run inside the request, up to 300 seconds on Vercel. A very large
  course may be interrupted and need a retry.
- Posts and grades released by the importer before this version stay released.
- Assignment and stream pages do not list attached files yet.
- Files over 50 MB, extra links beyond one link and one video per post, and
  Google Forms responses are not copied.
- A file whose database write fails after upload leaves an unused object in
  storage.
