# Teacher workbench · December 19, 2026

These features are implemented locally. See the [deployment procedure](deployment.md) before enabling real accounts or changing any hosted environment.

## Try it with a synthetic class

1. Sign in as an existing admin and grant a verified account Teacher access. Sign-ups start as students. Class membership determines teaching rights in each class. A system role change does not rewrite class roles.
2. Open Classwork → Unit Builder. Start from blank or use a configured AI provider with the [unit worker](unit-worker.md) running. Edit the assignment, questions, points and reading. Save a hidden draft and reopen it from Saved units. Saving a revision clears earlier automated review feedback.
3. Check the same class as a student. Drafts and teacher controls should be absent. Return to the teacher account, review the saved version, confirm and release. Every assignment and its reading appear together. A conflict requires reloading the saved unit.
4. Submit as the enrolled student. Save a grade as the teacher. Then return it. The student view, personal export and grade CSV show only returned values. Further private edits stay hidden until explicitly returned. Returned work is locked against resubmission.

## Scope and outstanding work

| Roadmap | Implemented locally | Still needed |
| --- | --- | --- |
| QL-00 | Session roles and suspension checked against the database, student registration, admin role controls and audit events | Verify existing staff grants and demo accounts before release. Confirm institutional onboarding. |
| QL-01 | Skip preview builds, check production migration status, separate manual migration job | Configure protected environments, remove shared preview credentials and retire old previews on the host. |
| QL-02–03 | Class and roster projections, draft policy, submission and local attachment authorization, grade snapshots and return notices | Validate cloud storage separately. Confirm legacy grades where an earlier return cannot be reconstructed. |
| QL-04 | Fresh PostgreSQL install, upgrade fixture, drift check, Chrome and API regression checks on PRs, main and nightly at 03:00 UTC | Observe the first hosted CI run and perform a real recovery drill. |
| QL-05 | Saved revisions, stale-edit rejection, atomic posting with receipt and in-app notifications | Immediate email remains best-effort after commit. Durable email retries are pending. |
| QL-06–09 | Manual and AI drafts, recent runs, classwork groups, release review, separate material view | Run the worker separately. Review the first pilot curriculum with a teacher before placing it. |

The grade CSV is a points-based reconciliation aid. Official records stay in the existing school system. No private curriculum, live school data or external AI provider is required for the [integration test](../tests/workbench.integration.mjs).

## Local rollout order

1. Apply the migrations and launch the [unit worker](unit-worker.md) alongside
   the app. Test a failed build and retry before enabling a provider.
2. In Classwork, use [Import curriculum](curriculum-import.md) to preview
   the sample against two sections. Review dates in each saved draft.
3. Open a saved version to [print or export a lesson](lesson-exports.md).
   OpenMAIC is optional and runs separately.
   A teacher can also ask for an optional [colleague review](colleague-review.md)
   of that exact version. It does not replace the review before release.
4. In Admin, use [Student and staff records](records.md) with synthetic people.
   This version supports one school per deployment. School approval, retention
   rules and finer staff permissions remain open before real records are used.
