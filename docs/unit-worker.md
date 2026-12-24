# Unit generation worker

Apply the Prisma migration before starting the web app and worker. Drain old web
instances running synchronous unit generation before starting the worker. The
worker treats active runs without a lease as interrupted, including jobs left by
the synchronous implementation.

Run the worker from the repository root with Node.js 20 or later. Supply
`DATABASE_URL`, the same `ENCRYPTION_KEY` as the web app for encrypted provider
settings, and the same `AI_*` configuration if using environment defaults. Export
these variables in the worker environment. The CLI does not load Next.js dotenv
files.

```sh
npm run worker
npm run worker -- --once
```

The default process continuously polls the queue and handles one run at a time.
`--once` marks expired jobs failed, attempts to claim at most one queued job,
and exits after processing it. An empty queue or a lost claim race is a normal
exit. A generation failure is recorded on the run. An unhandled queue or database
error exits with status 1 in one-shot mode. In continuous mode the worker retries
queue polling after two seconds. SIGTERM and SIGINT let the current attempt
finish before exit.

## Hosted trigger

`GET /api/cron/unit-worker` does the same work without a separate process. It is
off by default. A deployed trigger answers `{"processed":0,"skipped":"disabled"}`
until `UNIT_WORKER_HTTP_ENABLED` is exactly `true`.

Set `CRON_SECRET` in every Vercel project that deploys this repository, even where the
trigger stays off. The schedule always runs, and the secret is checked before the flag
so that strangers cannot learn its state. Without the secret, each of the 72 daily
calls fails with a 503.

To turn it on in Vercel, also set `UNIT_WORKER_HTTP_ENABLED=true` for production and
redeploy. If the project uses Deployment Protection, confirm that scheduled calls get
through; Vercel's documentation does not say. The schedule in `vercel.json` then calls it. Other hosts
can call it from any scheduler:

```sh
curl --max-time 310 -H "Authorization: Bearer $CRON_SECRET" https://your-domain.example/api/cron/unit-worker
```

- **Time limit.** Vercel stops a function after 300 seconds on every plan by
  default, and one build can need three calls of up to two minutes. The trigger
  starts a provider call only if it can time out and be saved before the limit.
  Otherwise it returns the build to the queue at its last checkpoint and the next
  trigger continues. It never repeats a call that was already started.
- **Overlap.** The trigger uses the same claims and leases as the CLI. Overlapping
  triggers, duplicate deliveries and a CLI worker can run together. Each build is
  claimed by one of them.
- **Uncertain calls.** If the platform kills the function during a call, the lease
  expires, the build becomes failed, and the teacher decides whether to retry.
- **Frequency.** The schedule runs every 20 minutes, which every Vercel plan
  accepts. Vercel can start a run up to 15 minutes late on Hobby and 1 minute late
  on Pro. A Pro team can change it to `* * * * *` for a pickup within about two
  minutes. That expression is not allowed on Hobby.
- **Reachable providers.** A build picked up by the hosted trigger calls its
  provider from the host. A `localhost` or private-network endpoint fails there,
  and there is no fallback to another provider. If teachers use such an endpoint,
  leave the trigger off and run the CLI worker on that network.

Check the queue with the authorized form of `/api/ready`, described in the
[deployment guide](deployment.md#health-and-readiness).

## Providers

For OpenAI-compatible providers, set `UNIT_WORKER_ALLOWED_BASE_URLS` in both
the web and worker environments to a comma-separated list of exact trusted base
URLs, such as `http://localhost:11434/v1`. Only include endpoints that are safe
for the worker to contact. Compatible endpoints cannot redirect requests.
Provider configurations are resolved for the run creator before each call.
Provider calls have a two-minute timeout and SDK retries are disabled.

## API

- `POST /api/classes/:id/agent/runs` with a unit build input returns
  `202 { run }` with status `PENDING`. A manual `{ drafts }` request still
  returns `201 { run }` with status `REVIEW`.
- `GET /api/classes/:id/agent/runs/:runId` returns `200 { run }`. Poll through
  `PENDING`, `PLANNING`, `AUTHORING`, and `REVIEWING`. A successful build
  finishes at `REVIEW` with an initial revision. A failed build has status
  `FAILED` and a public error string. An active build whose `leaseExpiresAt`
  has passed is eligible for retry, as is an active legacy run without a lease.
- `POST /api/classes/:id/agent/runs/:runId/retry` accepts `{}` and returns
  `202 { run }` for a failed or interrupted AI build. The caller must be the
  run creator and still have class owner or teacher access. Responses include
  400 for an invalid body, 403 for access denied, 404 for an unknown run in the
  class, and 409 for a run that cannot be retried.

Leases expire after five minutes and extend at step boundaries. Expired jobs
become failed and wait for explicit retry. Retry keeps the run ID and saved
checkpoints. A provider call whose result was never committed may be repeated
on explicit retry. A returned reviewer error is advisory and the worker makes
the saved drafts available for teacher review. The worker checks creator access
at checkpoints and before provider calls, and generates drafts only.
