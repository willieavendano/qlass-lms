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
npm run build
QLASS_TEST_DATABASE=1 npm run test:integration
```

The daily digest cron in `vercel.json` calls `/api/cron/digest` at 11:00 UTC.
Vercel sends `Authorization: Bearer $CRON_SECRET` automatically when
`CRON_SECRET` is set on the project.

Function limits: the AI course-builder run route and the digest route declare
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

## Google sign-in and existing accounts

Registration does not verify email addresses, so an account's address is unproven until Google confirms it. The first time someone signs in with Google using a verified address that matches an existing account (or, as staff, connects that Google account for Classroom import), Qlass:

- marks the address as verified and links the Google identity;
- removes the account's password and other linked sign-ins and, if there were any, its saved AI provider settings;
- signs out every earlier session; and
- if anything was removed, writes an `AccountChange` row and notifies the account owner.

Name, class memberships and posts are kept. Roster placeholders have nothing to remove and are simply claimed. Connecting a Google account with a *different* address (for Classroom import) changes none of this. A new Google identity whose address is not verified is refused.

The Classroom connect button, for teachers and admins, is the only thing that links an identity to the account already signed in. It links Google identities only, and the account owner is notified. Every other Google sign-in, and every GitHub sign-in, ignores an open session.

A second Google account that was connected only for Classroom import is removed too, and the notice says to connect Classroom again.

**Review after a handover.** Whoever used the account earlier may have shaped what it can reach. Find handovers in `AccountChange` (rows where `actorId` equals `targetId`), then check the account's system role, its class memberships and class roles, and any co-teachers added to its classes.

**Keep Google configured.** There is no password reset. If Google sign-in is later removed from an instance, handed-over users have no way in and no self-service recovery.

Accounts linked to Google before this behaviour existed are handed over the next time they sign in with a verified Google account for the same address. To estimate how many are waiting, run this query. The result is an upper bound: it also counts people who only connected a Google account with a different address.

```sql
SELECT count(*) FROM "User" u
WHERE u."emailVerified" IS NULL
  AND EXISTS (SELECT 1 FROM "Account" a WHERE a."userId" = u.id AND a.provider = 'google')
  AND (u."passwordHash" IS NOT NULL
    OR (SELECT count(*) FROM "Account" a WHERE a."userId" = u.id) > 1);
```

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
