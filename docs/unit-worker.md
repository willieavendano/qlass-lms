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
