# Privacy, export, deactivation and disposal

This describes what the code does today. It is not legal advice and makes no
claim of compliance with any law. The school decides whether this behaviour
meets its obligations.

During alpha, **the school's official gradebook is the source of record**. Qlass
grades are working copies to reconcile into it.

## Notice and alpha indicator

- `/privacy` is public and shows the same text to everyone, signed in or not. It
  is linked from the landing, sign-in and registration pages, every class page
  and Account settings.
- An admin sets the privacy contact and alpha mode at **Admin → Privacy & alpha**.
  Both apply to the whole instance; there is no per-class setting. The contact is
  public. Until it is set, the page tells people to ask their teacher, and the
  admin page flags it.
- Alpha mode starts on. It adds the "official gradebook is the record" line to
  every class page and the privacy page. It does not change any feature.

If you change what Qlass stores, shares or logs, update
`src/app/privacy/page.tsx` in the same pull request.

## What contacts other systems

Qlass has no analytics, telemetry or advertising code.

| From | To | When |
| --- | --- | --- |
| Browser | Google or GitHub image hosts | A profile picture from that account is shown |
| Browser | S3 or Supabase Storage | Uploading a file, if that storage provider is configured |
| Browser | Google or GitHub | Signing in with them |
| Server | Google Classroom and Drive | A teacher runs an import |
| Server | SMTP host | Email is configured and a person has not turned it off |
| Server | The configured AI provider | A teacher uses the unit builder. Prompts hold the teacher's topic, course context and draft lessons, not student records |
| Server | S3 or Supabase Storage | Files are stored there |

Fonts are downloaded when the app is built and served from the app itself. The
Next.js command-line tools send anonymous build telemetry to Vercel unless
`NEXT_TELEMETRY_DISABLED=1` is set; the `Dockerfile` sets it.

## Export

| Export | Who | Contents | Left out |
| --- | --- | --- | --- |
| Account settings → Download my data | The signed-in person | Profile, memberships, own posts, comments, notifications, submissions with the names of files turned in, returned grades | File contents, files attached to posts, grades the person gave, the profile picture link, linked Google or GitHub accounts, unreturned grades, private teacher notes, school records, unit drafts, curriculum imports, AI settings |
| Classwork → Export grades | A teacher of the class | Student names, emails and returned grades (CSV) | Unreturned grades, feedback, submitted work |

Each writes a `DataExport` row (who, which kind, which person or class, when)
before the file is sent. If the row cannot be written, the export fails. The
latest entries are shown at **Admin → Privacy & alpha**. Lesson prints and unit
exports contain no student data and are not logged. Copies taken directly from
the database are not logged either. A person can download their own data five
times an hour; the limit is kept in memory, so it is approximate when the app
runs on more than one instance. A `HEAD` request to either export is refused and
logs nothing.

There is no full class archive and no way for an admin to export another
person's data in the app.

## Deactivate or delete

**Deactivate** (Admin → account list) when someone leaves, or when Qlass refuses
to delete their account. This is the existing `User.suspended` flag:

- Sign-in is refused, and existing sessions fail at the next request. A direct
  upload link issued beforehand works until it expires (within hours).
- No email is sent to them. Their queued unit builds do not start.
- Memberships, posts, submissions and grades stay, so the class grade export is
  unchanged. They still appear in the class roster.
- An `AccountChange` row records who did it and when. It can be reversed.
- An admin cannot deactivate their own account. An instance with one admin needs
  a second before that person can be deactivated.
- The response and the admin page say how many classes have no active teacher
  left. Qlass has no screen for transferring a class, so plan cover first.
- Google or GitHub tokens stay stored. Revoke them at the provider if needed.

**Delete** (Account settings) is done by the person themselves. It is refused
when they gave grades, wrote posts holding other people's work, solely own a
class with members, or are the only active admin. For a student it removes
submissions and their grades. An `AccountChange` row with ids and role remains.

An admin cannot delete an account in the app.

Two things to do **before** an account is deleted, because neither can be done
afterwards:

- **Stored files.** Deletion removes the database rows that say which files the
  person uploaded, and storage keys do not contain a user id. List the keys
  first, then delete those objects from storage once the account is gone:

  ```sql
  SELECT "storageKey", "fileName" FROM "Attachment" WHERE "uploaderId" = '<user id>';
  ```

- **Google Classroom roster.** A Classroom import creates an account for any
  roster email that has none. If the person is still on the Google roster,
  re-running the import brings back their account, and with it the submissions
  and grades Google holds. Remove them from the roster first.

## Retention and disposal

Qlass has no retention schedule. Nothing is removed by age.

| Data | Removed by | Not removed by |
| --- | --- | --- |
| Class, posts, submissions, grades, unit drafts | Deleting the class in the database (below) | Archiving or deactivation |
| Uploaded files | Deleting the stored object by hand | Deleting an account, class or submission: only the database row goes |
| School records | Nothing in the app | Deleting the linked account |
| Curriculum imports and placements | Nothing in the app | Deleting the account or class |
| `AccountChange`, `DataExport`, record audit rows | Nothing in the app | Deleting the account or class |
| Backups | The operator's backup rotation | Any deletion in Qlass |

### Removing a class

There is no button for this. With written approval from whoever the school
authorizes, an operator with database access can:

1. Export the grades and anything else the school must keep.
2. Take a backup, and note when that backup will itself be destroyed.
3. List the files, and keep the list:

   ```sql
   SELECT a."storageKey" FROM "Attachment" a
   LEFT JOIN "Submission" s ON s.id = a."submissionId"
   LEFT JOIN "Assignment" w ON w.id = s."assignmentId"
   JOIN "Post" p ON p.id = COALESCE(a."postId", w."postId")
   WHERE p."classId" = '<class id>';
   ```

4. Delete the class. Posts, submissions, grades, comments, memberships and unit
   drafts go with it:

   ```sql
   DELETE FROM "Class" WHERE id = '<class id>';
   ```

5. Delete each listed object from storage (`UPLOAD_DIR`, S3 or Supabase).

Notifications already sent to members keep their titles, and curriculum
placement rows for the class remain.

## Questions for the school

These need a decision from the school before Qlass holds official records:

1. Who is the privacy contact, and who may approve a disposal?
2. How long are classes, submissions, grades, school records, audit rows and
   backups kept after a class ends or a person leaves?
3. May a student delete graded work, or should leaving always mean deactivation?
4. Who may request another person's data, how is identity checked, and in what
   form is it delivered?
5. Should guardians get access to notices or data beyond the public page?
6. Are the hosting, email, AI and sign-in providers approved for student data?
7. When may alpha mode be turned off?
