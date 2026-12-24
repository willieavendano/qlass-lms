# Colleague review

A teacher can ask one named colleague or administrator to read an exact saved
version of a unit and record an outcome. It is optional advice.

It is **not** the review before release. A class teacher must still open the
saved version, confirm they reviewed it, and release it. The publish route does
not read colleague reviews, and an approval posts nothing.

| Term in the app | What it is | Where it lives |
| --- | --- | --- |
| Review & release | The class teacher's own mandatory check | `AgentRun.publication` |
| AI reviewer | Advisory notes made during generation | `AgentRun.review` |
| Colleague review | Optional advice from another person | `ColleagueReview` |

## Use it

1. In Classwork → Unit Builder, save a unit and choose **Ask a colleague**.
   Enter their account email and, if useful, what to look at.
2. They get a notification and find the unit under **Reviews**. They can
   comment, approve, or ask for changes with a comment.
3. The result appears next to "Hidden draft" in Saved units. If you edit the
   unit, the result stays with the old version and the list says so. Ask again
   for the new version. The reviewer sees what changed since their last decision.
4. **Withdraw** a pending request, or **End access** after a decision. Either
   stops the reviewer opening it on their next request. A decision stays on record.
   To correct a mistaken decision, end access and ask again: each reviewer's
   newest outcome for a version is the one that counts.

## Who can review

An active account with the Teacher or Administrator system role, named by a
teacher of the class. It cannot be the requester, or a student or guardian in
that class. Staff records are not consulted: they are optional and admin-only.

A reviewer gets no class membership. They see the unit's objectives, lessons,
material, assignments, due dates, recorded source, the class name, and the
names in the review. They do not see students, submissions, grades, other
drafts, AI provider or model settings, or later versions they were not sent.
Being an administrator gives no access to a review addressed to someone else.
All teachers of the class can see the review history.

## Data

- `ColleagueReview` points at one immutable `UnitRevision` and copies the
  objectives and source recorded for that version, because the run's outline
  can change later.
- `ColleagueReviewEvent` is append-only. Its unique key, written in the same
  transaction as the notification, means a retried request adds neither twice.
- Nothing in this feature writes `AgentRun`. Its `updatedAt` is the version
  token that release checks.
- Notifications name the unit and the person, never the comment text. Immediate
  email is best-effort after commit, as elsewhere.
- Account ids are plain columns. If a reviewer deletes their account, their
  decision and comments remain and show "Removed account". A teacher cannot
  delete their own account while units they built in a surviving class have
  colleague review history, including an unanswered request from a co-teacher.
  An admin can deactivate it instead.
- Each person can send 30 review requests and 30 comments an hour.

## API

| Method | Path | Who |
| --- | --- | --- |
| GET, POST | `/api/classes/:id/agent/runs/:runId/reviews` | Teachers of the class |
| GET | `/api/reviews` | The signed-in staff member's own requests |
| GET, POST | `/api/reviews/:reviewId` | The named reviewer while open; teachers of the class |

Requests for a review you may not open return 404 whether or not it exists.

## Not included

Archiving units, comments on a single question, scoring or comparing teachers,
AI review steps, template libraries, and source allowlists.
