# Production release and recovery

Use this for every production release that changes the schema, and to bring
production back after its database was suspended or lost. One named operator runs
it from start to finish. Never run it from an agent or an unattended job.

The order is fixed: **close, restore, back up, migrate, deploy, smoke check, open.**
Migrating before a backup, or deploying before migrating, removes a way back.

## How a release is gated

- Vercel builds `main` and then runs `prisma migrate status`. The build fails when
  migrations are pending **or the database is unreachable** (`P1001`). A failed
  build changes nothing: the last good deployment keeps serving.
- Nothing applies migrations automatically. The `migrate` job in
  `.github/workflows/ci.yml` does it, only when started by hand on `main`, only
  after the full `validate` job passes on the same commit.

## Before you start

- [ ] You know the exact commit to release, and CI is green on it.
- [ ] No other merge to `main` is planned until you finish.
- [ ] The GitHub `production` environment requires a reviewer and only allows `main`.
- [ ] Its secret `QLASS_MIGRATION_URL` is set to the **session-mode** connection on
      port 5432 (`POSTGRES_URL_NON_POOLING`). Do not use the transaction pooler on
      port 6543. GitHub runners have no IPv6, so a host that resolves only to IPv6
      will also fail with `P1001`.
- [ ] You have written down the current production deployment, for rollback.
- [ ] Unit generation is off (`UNIT_WORKER_HTTP_ENABLED` is not `true`) and any
      separate worker process is stopped.
- [ ] `CRON_SECRET` is set in **every** Vercel project that deploys this repository,
      staging included. The unit-worker schedule runs even while the worker is off,
      and without the secret each call fails with a 503.
- [ ] Teachers know when the app will be closed.

## Close the app

Do this **before** the database comes back. A failed or pending build leaves the old
deployment live, so a resumed database puts the old app straight back into use. If a
teacher returns a grade there after the migration has run, the student sees no grade
in the new app. Anything written after the backup is lost if you have to restore it.

1. In the Vercel project, open Firewall and add a custom rule named `release-closed`:
   if **Request Path** starts with `/`, then **Deny**. Publish it. Custom rules are
   available on every plan and take effect without a deployment.
2. Verify from two networks, for example office Wi-Fi and a phone on mobile data.
   `/login` and `/api/health` must be refused on the production domain **and** on the
   current deployment's own `.vercel.app` URL. Do not continue until all are.
3. Wait five minutes, so that requests already running reach their time limit.

The rule blocks incoming requests only. Builds and the migration job still work. It
also blocks scheduled calls, including the digest.

If you cannot use the firewall, **Settings → General → Pause Project** shows everyone
a 503. It has no exception for the operator, and resuming opens the app to everyone,
so step 5 would run with the app open. Vercel's documentation does not say how a
pause affects builds.

## 1. Restore the database

Resume the suspended resource from the provider's dashboard. Wait until it accepts
connections, then check it from a trusted machine. Set `DIRECT_URL` in the shell
from a password manager, not on the command line, where it would be kept in history.

```sh
export DATABASE_URL="$DIRECT_URL"
npx --no-install prisma migrate status
```

Expect the database to be reachable and list the pending migrations. For the
December 2026 recovery, applied migrations should end at
`20260707000000_pilot_features`. Stop if the output reports a failed migration, or
one that exists in the database but not in the repository.

If the data is gone and must come from a backup, restore into a **new** database with
the command in step 2 and check it. Then [point everything at the new
database](#replacing-the-database) before you continue.

## 2. Back up

> **Not yet rehearsed.** The commands in this step have not been run against a Qlass
> database. Try them on staging first, and correct this page if they need changes.

Use PostgreSQL client tools at least as new as the server.

```sh
pg_dump "$DIRECT_URL" --format=custom --no-owner --no-privileges --schema=public --file=qlass-before-release.dump
pg_restore --list qlass-before-release.dump | grep -c "TABLE DATA"
```

Restore it into an empty scratch database. `--clean` **drops existing tables**, so
check that `SCRATCH_URL` is not production before you press Enter.

```sh
pg_restore --dbname="$SCRATCH_URL" --clean --if-exists --no-owner --no-privileges \
  --single-transaction qlass-before-release.dump
```

- [ ] The table count is plausible and the file is stored encrypted outside the
      hosting provider.
- [ ] The dump has been restored into a scratch database, and row counts for
      `User`, `Class`, `Submission` and `Grade` match production. An untested dump
      is not a backup.
- [ ] The private storage bucket is copied separately. A database dump holds file
      records, not the files.

`pg_dump` rejects Prisma's `?schema=public` and `?pgbouncer=true` parameters.
Remove them from the URLs in this step. Leaving out owners and
privileges avoids errors about provider roles that the target does not have. If the
replacement database needs such grants, its provider must add them.

## 3. Apply migrations from the verified commit

1. In GitHub, open Actions → CI → Run workflow on `main` with **apply_migrations**.
2. Confirm that the run shows the commit you chose. Approve the `production`
   environment only after `validate` passes.
3. The job runs `prisma migrate deploy`, then `prisma migrate status`. Continue
   only when it reports that the schema is up to date.

### If a migration fails

Keep the app closed. Prisma refuses every later `migrate deploy` with `P3009` until
the failed migration is resolved, so a fixed commit alone does not help.

1. Read the error in the job log and note the migration's name.
2. Compare the database with that migration's SQL. A failure usually undoes the whole
   file, but do not assume it. Undo any change that did take effect.
3. If you cannot tell what was applied, or data was damaged, stop here and
   [restore the backup](#going-back-to-the-backup).
4. Merge the reviewed fix to `main`.
5. From a trusted machine, with both URLs set as in step 1, mark the attempt as undone:

   ```sh
   npx --no-install prisma migrate resolve --rolled-back "<migration name>"
   ```

6. Run the migration job again on the fixed commit, and release that commit.

Never use `--applied` to get past a failure. It records the migration as done without
running it. This sequence was rehearsed locally with a migration that fails on
purpose. It has not been run against a hosted database.

## 4. Deploy

Redeploy the same commit to production in Vercel. The build should finish with
`Database schema is up to date!`. A redeploy is also what picks up changed
environment variables.

## 5. Smoke check

First let only yourself in. Edit the `release-closed` rule so that it also requires
**IP Address** *is not any of* your own public address, and publish it. Confirm that
the phone on mobile data is still refused.

```sh
SMOKE_URL=https://your-app-host.example node scripts/smoke.mjs
```

This sends anonymous, read-only requests and exits nonzero if anything fails. Then
check by hand with synthetic accounts:

- [ ] A teacher and a student can sign in, and the student cannot open Admin.
- [ ] A teacher's private draft stays invisible to the student.
- [ ] A previously uploaded file downloads.
- [ ] Previously returned grades still show the same score to the student.

Then look for grades that the old app returned after the migration ran:

```sql
SELECT s."id" AS submission, g."id" AS grade
FROM "Submission" s JOIN "Grade" g ON g."submissionId" = s."id"
WHERE s."status" = 'RETURNED' AND g."returnedSnapshot" IS NULL;
```

Expect no rows. Each row is a grade that its student can no longer see. Do not fill in
the snapshot by hand. After opening, have the teacher review the grade and return it
again.

Queue and storage detail needs the scheduler secret:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" https://your-app-host.example/api/ready
```

Open access only now: delete the `release-closed` rule, publish, and check from the
phone. Turn unit generation back on last; see [Unit generation worker](unit-worker.md).

## Roll back

| Situation | Action |
| --- | --- |
| Build failed | Nothing to undo. The old deployment is still live. |
| New app misbehaves, data is fine | Promote the previous deployment in Vercel. Leave the schema migrated. |
| A migration failed or damaged data | Close the app. Follow [Going back to the backup](#going-back-to-the-backup). |

The December 2026 migrations only add tables, columns and indexes, plus one data
change that clears score text from old grade notifications. The rehearsal below
confirms that writes in the previous version's format still succeed afterwards.
There are no down migrations. Three limits apply to an app-only rollback:

- The previous version does not understand returned-grade snapshots. **Freeze
  posting and grading** while it is live, and review any grade changed meanwhile.
- It generates units inside the web request and holds no lease, so a running worker
  would mark its runs as interrupted. Keep every worker off.
- Its Vercel configuration has no unit-worker schedule, and its build command runs
  `prisma migrate deploy` itself. **Promote** the existing deployment. Do not
  rebuild that old commit against the migrated database.

### Replacing the database

A Vercel deployment keeps the environment values it was created with. Changing them,
or promoting an older deployment, does not move it to another database. Whenever the
database is replaced:

1. Update `DATABASE_URL` and `DIRECT_URL` for production in Vercel.
2. Update `QLASS_MIGRATION_URL` in GitHub's `production` environment. Otherwise the
   next migration goes to the old database.
3. If file storage moved too, update its variables and copy the files.
4. Create a new production build. Do not promote or use Instant Rollback to reach a
   deployment from before the change: it still uses the old database.

### Going back to the backup

Restoring loses everything written since the backup. Record those changes first. Keep
the app closed, restore into a new database, and update the values above. The restored
database is at the old schema, so the current commit cannot build against it yet.
Choose one:

- **Go forward (preferred).** Once the migration is fixed, repeat steps 3 to 5
  against the new database.
- **Go back to the old version.** This is the one case for rebuilding the old commit.
  First confirm with `prisma migrate status`, run from the current commit, that the
  database has none of the newer migrations. Then use **Redeploy** on the old
  deployment. Its build runs `prisma migrate deploy`, which must log
  `No pending migrations to apply`, because that commit contains only `0_init` and
  `20260707000000_pilot_features`. Run step 5 without its grade query, because the old
  schema has no snapshot column.

The old commit's build command was rehearsed locally against a fresh database at that
schema and succeeded. Rebuilding it on Vercel, or against a restored dump, was not.

## The database is unreachable at build time

`P1001` after a successful compile means that the release gate worked. Do not
remove `prisma migrate status`, and do not add `migrate deploy` to the build to get
past it. Without the check, an app that needs the new schema can go live against
the old one.

1. Check whether the database is suspended, paused or out of quota. If so, start at
   step 1.
2. If `/api/ready` on the live site is healthy, only the build cannot connect.
   Check the production value of `DIRECT_URL`, which `migrate status` uses.
3. Redeploy the same commit once `prisma migrate status` succeeds from a trusted
   machine.

## Rehearse the upgrade

CI runs this on every pull request against disposable PostgreSQL:

```sh
DATABASE_URL="postgresql://qlass:qlass@localhost:5432/qlass_test?schema=public" \
  node tests/upgrade-rehearsal.mjs
```

It creates its own database at `20260707000000_pilot_features`, loads synthetic
classes, submissions and grades, and applies the remaining migrations with
`prisma migrate deploy`. It then checks that:

- `migrate status` refuses the database before the upgrade and accepts it after;
- every existing row is unchanged, apart from the notification text above;
- a returned grade gets its snapshot, and an unreturned one stays private;
- the final schema matches `schema.prisma`;
- writes in the previous version's format still succeed.

After production has been upgraded, move `FROM` in that file to the last migration
production has applied. The rehearsal uses a small synthetic data set. It does not
measure how long migrations take on production data, and it does not test the
backup, restore or recovery steps above.
