import { strict as assert } from "node:assert";

// The hosted trigger must be as safe as the worker process: whatever overlaps,
// one queued run is generated once and gets one draft revision.
export async function checkWorkerTrigger({ db, teach, builds, provider, origin, cronSecret, teacher }) {
  const get = async (path, headers = {}) => {
    const res = await fetch(origin + "/api" + path, { headers, redirect: "manual" });
    return { status: res.status, body: await res.json() };
  };
  const operator = { authorization: "Bearer " + cronSecret };
  const trigger = (headers = operator) => get("/cron/unit-worker", headers);

  const { run } = await teach(builds, "POST", { topic: "Forces", assignmentCount: 1 }, 202);
  await db.agentRun.update({ where: { id: run.id }, data: { updatedAt: new Date(Date.now() - 7_200_000) } });

  // Refused callers claim nothing. A teacher session is not a scheduler.
  for (const headers of [{}, { authorization: "Bearer wrong" }, { cookie: "next-auth.session-token=" + teacher.token }]) {
    assert.equal((await trigger(headers)).status, 403);
  }
  assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).status, "PENDING");

  assert.deepEqual(await get("/ready"), { status: 200, body: { ready: true } });
  const detail = (await get("/ready", operator)).body;
  assert.equal(detail.ready, true);
  assert.equal(detail.checks.storage, true);
  assert.equal(detail.checks.worker.status, "stalled");
  assert.equal(detail.checks.worker.queued, 1);
  assert.ok(detail.checks.worker.oldestQueuedSeconds >= 7_200);
  assert.doesNotMatch(JSON.stringify(detail), new RegExp(run.id));

  provider.queue(
    { title: "Forces", objectives: ["Compare"], lessons: [{ title: "Pull", summary: "Observe" }] },
    { assignments: [{ title: "Tension", instructions: "Sketch.", points: 2, questions: ["Which way?"] }],
      material: { title: "Arrows", body: "Label forces" } },
    { summary: "Fine", clarityScore: 4, gradeLevelFit: "on_level", sourceSafety: "pass", findings: [] },
  );
  const calls = provider.calls();
  const results = await Promise.all([trigger(), trigger()]);
  assert.deepEqual(results.map((r) => r.status), [200, 200]);
  assert.equal(results[0].body.processed + results[1].body.processed, 1);
  assert.equal(provider.calls() - calls, 3, "Each generation step must be paid for once");

  const done = (await teach(builds + "/" + run.id)).run;
  assert.equal(done.status, "REVIEW");
  assert.equal(done.publication, null, "Generated drafts still wait for a teacher");
  assert.equal(await db.unitRevision.count({ where: { runId: run.id } }), 1);

  assert.deepEqual((await trigger()).body, { processed: 0 });
  const idle = (await get("/ready", operator)).body.checks.worker;
  assert.deepEqual(idle, { status: "ok", hostedTrigger: true, queued: 0, oldestQueuedSeconds: null, expiredLeases: 0 });
}
