# Teacher workbench · December 16, 2026

This is the first implementation pass. Release status is independent of code status. See the [deployment procedure](deployment.md) before enabling real accounts or changing any hosted environment.

## Try it with a synthetic class

1. Sign in as an existing admin and grant a verified account Teacher access. Sign-ups start as students. Class membership determines teaching rights in each class. A system role change does not rewrite class roles.
2. Open Classwork → Unit Builder. Start from blank or use a configured AI provider. Edit the assignment, questions, points and reading. Save a hidden draft and reopen it from Saved units. Saving a revision clears earlier automated review feedback.
3. Check the same class as a student. Drafts and teacher controls should be absent. Return to the teacher account, review the saved version, confirm and release. Every assignment and its reading appear together. A conflict requires reloading the saved unit.
4. Submit as the enrolled student. Save a grade as the teacher. Then return it. The student view, personal export and grade CSV show only returned values. Further private edits stay hidden until explicitly returned. Returned work is locked against resubmission.

## Scope and outstanding work

| Roadmap | Implemented locally | Still needed |
| --- | --- | --- |
| QL-00 | Session roles and suspension checked against the database, student registration, admin role controls and audit events | Verify existing staff grants and demo accounts before release. Confirm institutional onboarding. |
| QL-01 | Skip preview builds, check production migration status, separate manual migration job | Configure protected environments, remove shared preview credentials and retire old previews on the host. |
| QL-02–03 | Class and roster projections, draft policy, submission and local attachment authorization, grade snapshots and return notices | Validate cloud storage separately. Confirm legacy grades where an earlier return cannot be reconstructed. |
| QL-04 | Fresh PostgreSQL install, upgrade fixture, drift check, Chrome and API regression checks on PRs, main and nightly at 03:00 UTC | Observe the first hosted CI run and perform a real recovery drill. |
| QL-05 | Saved revisions, stale-edit rejection, atomic posting with receipt and in-app notifications | Immediate email remains best-effort after commit. Durable delivery retries and cross-section placement are pending. |
| QL-06–09 | Manual and AI drafts, recent runs, classwork groups, release review, separate material view | Generation still runs in the HTTP request. Add worker checkpoints, curriculum dry run and print export before expanding the pilot. |

The grade CSV is a points-based reconciliation aid. Official records stay in the existing school system. No private curriculum, live school data or external AI provider is required for the [integration test](../tests/workbench.integration.mjs).
