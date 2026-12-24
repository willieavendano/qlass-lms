# Production release and recovery

Use this for every production release that changes the schema, and to bring
production back after its database was suspended or lost. One named operator runs
it from start to finish. Never run it from an agent or an unattended job.

The order is fixed: **restore, back up, migrate, deploy, smoke check, open.**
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
- [ ] Teachers know that posting and grading pause during the window.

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

If the data is gone and must come from a backup, restore into a **new** database,
check it, and only then point the app at it.

## 2. Back up

Use PostgreSQL client tools at least as new as the server.

```sh
pg_dump "$DIRECT_URL" --format=custom --no-owner --schema=public --file=qlass-before-release.dump
pg_restore --list qlass-before-release.dump | grep -c "TABLE DATA"
```

- [ ] The table count is plausible and the file is stored encrypted outside the
      hosting provider.
- [ ] The dump has been restored into a scratch database, and row counts for
      `User`, `Class`, `Submission` and `Grade` match production. An untested dump
      is not a backup.
- [ ] The private storage bucket is copied separately. A database dump holds file
      records, not the files.

`pg_dump` rejects Prisma's `?schema=public` and `?pgbouncer=true` parameters.
Remove them from the URL for these two commands.

## 3. Apply migrations from the verified commit

1. In GitHub, open Actions → CI → Run workflow on `main` with **apply_migrations**.
2. Confirm that the run shows the commit you chose. Approve the `production`
   environment only after `validate` passes.
3. The job runs `prisma migrate deploy`, then `prisma migrate status`. Continue
   only when it reports that the schema is up to date.

If a migration fails, **do not** rerun it and do not use `migrate resolve` to
silence it. Each migration is recorded as failed until someone resolves it. Keep
the app closed, read the error, and either fix it in a new reviewed commit or
restore the backup.

## 4. Deploy

Redeploy the same commit to production in Vercel. The build should finish with
`Database schema is up to date!`. A redeploy is also what picks up changed
environment variables.

## 5. Smoke check

```sh
SMOKE_URL=https://your-app-host.example node scripts/smoke.mjs
```

This sends anonymous, read-only requests and exits nonzero if anything fails. Then
check by hand with synthetic accounts:

- [ ] A teacher and a student can sign in, and the student cannot open Admin.
- [ ] A teacher's private draft stays invisible to the student.
- [ ] A previously uploaded file downloads.
- [ ] Previously returned grades still show the same score to the student.

Queue and storage detail needs the scheduler secret:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" https://your-app-host.example/api/ready
```

Open access only now. Turn unit generation back on last; see
[Unit generation worker](unit-worker.md).

## Roll back

| Situation | Action |
| --- | --- |
| Build failed | Nothing to undo. The old deployment is still live. |
| New app misbehaves, data is fine | Promote the previous deployment in Vercel. Leave the schema migrated. |
| A migration failed or damaged data | Close the app. Restore the backup into a new database and point the app at it. |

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
  rebuild that old commit.

Restoring a backup loses everything written since it was taken. Export or record
those changes first.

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
backup or restore commands above.
