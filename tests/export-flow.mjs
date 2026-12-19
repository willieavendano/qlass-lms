import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";

export async function checkExport({ teach, learn, builds, uploadDir, drafts }) {
  const { run } = await teach(builds, "POST", { drafts }, 201);
  const route = builds + "/" + run.id + "/openmaic?version=";
  const path = route + encodeURIComponent(run.updatedAt);
  await learn(path, "GET", undefined, 403);
  await teach(route + "old", "GET", undefined, 409);
  const source = await teach(path);
  assert.match(source, /Track lab/);
  assert.doesNotMatch(source, /points|userId|privateComment/);
  const file = join(uploadDir, "lesson.md");
  await writeFile(file, source);

  const requests = [];
  const service = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push([req.url, req.method, body]);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify([{ materialId: "example" }, { jobId: "run-1" }, { status: "completed" }][requests.length - 1]));
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  try {
    const cli = (...args) => promisify(execFile)(process.execPath, ["scripts/openmaic.mjs", ...args], {
      env: { OPENMAIC_LOCAL_URL: "http://127.0.0.1:" + service.address().port },
    });
    const { jobId } = JSON.parse((await cli("--submit", file)).stdout);
    assert.equal(JSON.parse((await cli("--status", jobId)).stdout).status, "completed");
    assert.deepEqual(requests[0], ["/api/materials", "POST", source]);
    assert.equal(requests[1][0], "/api/generate-classroom");
    assert.deepEqual(JSON.parse(requests[1][2]).materialIds, ["example"]);
    assert.deepEqual(requests[2], ["/api/generate-classroom/run-1", "GET", ""]);
  } finally {
    service.close();
  }
}
