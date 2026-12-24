import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";

export async function mockProvider() {
  const replies = [
    { title: "Motion", objectives: ["Measure"], lessons: [{ title: "Lab", summary: "Observe" }] },
    null, // interrupt the author, after the outline has been saved
    { assignments: [{ title: "Slope", instructions: "Plot.", points: 2, questions: ["Speed?"] }],
      material: { title: "Graph", body: "Label axes" } },
    { summary: "OK", clarityScore: 4, gradeLevelFit: "on_level", sourceSafety: "pass", findings: [] },
  ];
  let calls = 0;
  const service = createServer((req, res) => {
    req.resume();
    calls += 1;
    const reply = replies.shift();
    res.setHeader("Content-Type", "application/json");
    if (!reply) {
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: { message: "Offline" } }));
    }
    res.end(JSON.stringify({
      id: "mock", model: "mock", created: 1, object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(reply) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 30, total_tokens: 40 },
    }));
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const base = "http://127.0.0.1:" + service.address().port + "/v1";
  return {
    stop: () => service.close(),
    queue: (...more) => replies.push(...more),
    calls: () => calls,
    env: { AI_PROVIDER: "openai-compatible", AI_MODEL: "mock", AI_BASE_URL: base, UNIT_WORKER_ALLOWED_BASE_URLS: base },
  };
}

export async function checkWorker({ db, teach, learn, builds, provider, url }) {
  const tick = () => promisify(execFile)("npm", ["run", "worker", "--", "--once"], {
    env: { PATH: process.env.PATH, DATABASE_URL: url.href, DIRECT_URL: url.href, ...provider.env },
    timeout: 15000,
  });
  const { run } = await teach(builds, "POST", { topic: "Motion", assignmentCount: 1 }, 202);
  const path = builds + "/" + run.id;
  assert.equal(run.status, "PENDING");
  await tick();
  const failed = (await teach(path)).run;
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.outline.title, "Motion");
  await learn(path + "/retry", "POST", {}, 403);
  await teach(path + "/retry", "POST", {}, 202);
  await teach(path + "/retry", "POST", {}, 409);
  await Promise.all([tick(), tick()]);
  const resumed = (await teach(path)).run;
  assert.equal(resumed.status, "REVIEW");
  assert.equal(resumed.review?.summary, "OK");
  assert.deepEqual(resumed.outline, failed.outline);
  assert.equal(await db.unitRevision.count({ where: { runId: run.id } }), 1);
  await learn(path, "GET", undefined, 403);
}
