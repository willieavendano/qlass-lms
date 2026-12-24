# Deployment Guide

Qlass is a dynamic Next.js application with PostgreSQL. GitHub Pages can host a landing page or documentation, but it cannot host the full app because Qlass needs API routes, authentication, file uploads, and a database.

## Hosted deployment: Vercel + Supabase (the pilot setup)

The reference hosted deployment runs the Next.js app on Vercel and uses one
Supabase project for both Postgres and file storage. Everything is provisioned
through the Vercel Marketplace so env vars land in the project automatically.

1. **Link the project and provision Supabase**
   ```bash
   vercel link --project qlass
   vercel integration add supabase --name qlass   # accept the Marketplace terms in the browser when prompted
   ```
   The integration injects `POSTGRES_PRISMA_URL` (pooled), `POSTGRES_URL_NON_POOLING`
   (direct), `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and friends.
2. **Map the Prisma URLs.** Prisma reads `DATABASE_URL` (runtime, pooled) and
   `DIRECT_URL` (migrations, direct). Set both on Vercel:
   ```bash
   vercel env add DATABASE_URL production   # value of POSTGRES_PRISMA_URL
   vercel env add DIRECT_URL production     # value of POSTGRES_URL_NON_POOLING
   ```
3. **Separate environments.** Configure production-only `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `ENCRYPTION_KEY`, `CRON_SECRET`, `STORAGE_PROVIDER=supabase` and `SUPABASE_STORAGE_BUCKET=qlass-uploads`. Verify the Marketplace integration does not export live database or storage credentials to preview environments. Revoke any previously shared preview access and retire old previews before a school pilot.
4. **Create private storage.** Keep the production bucket private. Use an independent project and synthetic users for staging. The repository ignores nonproduction Git builds and the build command refuses nonproduction deployments. Keep this guard until preview credentials, email, OAuth and storage are isolated. See [Vercel configuration](https://vercel.com/docs/project-configuration/vercel-json#ignorecommand).
   For the ordered procedure, including recovery and rollback, follow the
   [production release and recovery runbook](release-runbook.md).
5. **Verify before migration.** Protect the GitHub production environment with required reviewers and main-only branch restrictions. Set its environment-only secret `QLASS_MIGRATION_URL` to the direct connection. Confirm a recoverable database and file backup. For a schema release, run the CI workflow manually on reviewed main with `apply_migrations` enabled. It requires passing validation and serializes production migrations. PRs, pushes and nightly runs only use disposable PostgreSQL. An operator can instead run `npm run db:migrate:deploy` in a controlled release environment.
6. **Deploy the verified main commit.** The hosted build runs `npm run build` and checks `prisma migrate status`. Pending migrations block deployment. Redeploy that commit after the approved migration if necessary. Check both health and readiness and verify synthetic logins, role restrictions and a private draft before opening access. Keep the previous compatible app available. A rollback to a version that lacks grade snapshots requires a posting freeze and reconciliation before the new version resumes.
7. **Account setup.** Public registration creates students. Have an authorized operator verify a staff identity and provision the first admin through controlled database administration. Existing admins can grant roles under Admin. Never use the demo seed on a real school deployment.

### Workbench transition

The December migration adds a returned-grade snapshot, unit revisions, publication receipts and account-change records. It removes legacy score text from grade notification bodies. A grade with an old return timestamp but a newer private edit is ambiguous. Only submissions still marked returned are backfilled. Review unconfirmed rows with their teacher before returning them. Previously published units remain read-only. During migration pause legacy grade writes, then cut over to the new app before restarting writes.

### Reproduce the release checks locally

Use a clean checkout without production environment files, Node 22, Chrome and a disposable PostgreSQL 16 instance. Set `DATABASE_URL` and `DIRECT_URL` to the same local `qlass_test` database. The integration suite starts the standalone server on loopback port 34817 with ephemeral test sessions and local temporary storage.

```sh
npm ci
npm run prisma:validate
npm run lint
npm run typecheck
npm test
npm run db:migrate:deploy
node tests/upgrade-rehearsal.mjs
npm run build
QLASS_TEST_DATABASE=1 npm run test:integration
```

The daily digest cron in `vercel.json` calls `/api/cron/digest` at 11:00 UTC.
Vercel sends `Authorization: Bearer $CRON_SECRET` automatically when
`CRON_SECRET` is set on the project.

`vercel.json` also schedules `/api/cron/unit-worker`, which does nothing until
`UNIT_WORKER_HTTP_ENABLED=true`. See [Unit generation worker](unit-worker.md).

### Health and readiness

- `GET /api/health` is a liveness probe. It uses no database. Use it for deploy
  healthchecks.
- `GET /api/ready` returns `{"ready":true}`, or 503 when the database or file
  storage is unreachable. The storage verdict is cached for 15 seconds. With
  `Authorization: Bearer $CRON_SECRET` it also reports each check, the number of
  queued unit builds, the age of the oldest one and the number of expired leases.
  `checks.worker.status` is `stalled` when a build has waited over an hour or a
  lease has expired. That is worth an alert, but it does not make the app unready.
  An expired lease clears on the next worker pass.
- With `STORAGE_PROVIDER=s3`, credentials limited to objects get a 403 for the
  bucket check. That counts as reachable, so it does not prove the credentials work.

`scripts/smoke.mjs` runs anonymous read-only checks against a deployed site. The
nightly **Staging smoke** workflow runs it once the repository secrets
`STAGING_SMOKE_URL` and `STAGING_PROTECTION_BYPASS` both exist, and otherwise skips.

Function limits: the unit-worker trigger and the digest route declare
`maxDuration = 300` seconds, which is the Fluid Compute default. Uploads never
touch the function filesystem (they go straight to Supabase via signed URLs).
The in-memory rate limiter is best-effort on Vercel; see `src/lib/ratelimit.ts`.

## Other hosts (Docker)

The `Dockerfile` (standalone Next.js output) and `docker compose --profile full`
still work for Render, Fly.io, a VPS, or a school server. You need:

- Node.js 20+ and PostgreSQL 16+
- HTTPS in front of the app
- Persistent file storage or S3/Supabase Storage (never `local` without a volume)
- Automated database backups
- A pre-start step that runs `npm run db:migrate:deploy`

## Email notifications and the daily digest

Email is optional: without `SMTP_HOST`, sends are logged no-ops and in-app
notifications still work. To deliver email, set the `SMTP_*` vars from
`.env.example`. Users choose Immediate / Daily digest / Off in Settings.

On Vercel the digest is scheduled by `vercel.json`. Elsewhere, any scheduler can call:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://your-domain.example/api/cron/digest
```

Set `CRON_SECRET` in the app environment and schedule the call once a day
(GitHub Actions schedule, system cron, or any cron host). The endpoint is
idempotent per day: it only emails unread notifications created since each
user's last digest.

## Production database policy

Local prototyping can use:

```bash
npm run db:push
```

Production deployments should use checked-in migrations:

```bash
npm run db:migrate:deploy
```

The repository ships a migration baseline (`prisma/migrations/0_init`) plus
follow-ups. A database created by the old `db push` flow must be baselined once
before `migrate deploy` will run against it:

```bash
DATABASE_URL=<url> DIRECT_URL=<url> npx prisma migrate resolve --applied 0_init
```

## Public site and custom domains

The class site at `class.avendano.xyz` is the public entry point and links to
the app host. The app host must resolve over HTTPS and match `NEXTAUTH_URL`
exactly; when a custom domain is attached in Vercel, update `NEXTAUTH_URL` (and
any Google OAuth redirect URIs) in the same change.
