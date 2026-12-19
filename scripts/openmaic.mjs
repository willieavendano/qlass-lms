// OpenMAIC v1.7.0, isolated single-owner development instance only.
// No Qlass credentials, database, session cookies or provider keys are needed.
import { readFile } from "node:fs/promises";

const [command, arg, ...extra] = process.argv.slice(2);
const jobPattern = /^[A-Za-z0-9_-]{1,200}$/;
async function main() {
  if (extra.length || !arg || !(command === "--submit" ? arg.endsWith(".md") :
    command === "--status" && jobPattern.test(arg))) {
    throw new Error("Use --submit reviewed.md or --status JOB_ID");
  }
  const url = new URL(process.env.OPENMAIC_LOCAL_URL || "http://127.0.0.1:3001");
  if (!["127.0.0.1", "[::1]"].includes(url.hostname) || url.protocol !== "http:" ||
      url.href !== url.origin + "/") throw new Error("Use a loopback HTTP origin only");
  async function request(path, init) {
    const response = await fetch(url.origin + path, {
      ...init, signal: AbortSignal.timeout(30000), redirect: "error",
    });
    if (!response.ok) throw new Error("OpenMAIC returned " + response.status + " on " + path);
    return response.json();
  }
  if (command === "--status") {
    const result = await request("/api/generate-classroom/" + arg);
    console.log(JSON.stringify({ jobId: arg, status: result.status, step: result.step }));
    return;
  }
  const body = await readFile(arg);
  if (!body.length || body.length > 1000000) throw new Error("Use 1–1,000,000 bytes of Markdown");
  const { materialId } = await request("/api/materials", {
    method: "POST", body,
    headers: { "Content-Type": "text/markdown", "X-Material-Filename": "qlass-unit.md" },
  });
  if (typeof materialId !== "string" || !materialId) throw new Error("Missing material ID");
  const { jobId } = await request("/api/generate-classroom", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requirement: "Teach the attached lesson in three slides, one worked example and one check for understanding. Use only the supplied source.",
      materialIds: [materialId],
    }),
  });
  if (typeof jobId !== "string" || !jobPattern.test(jobId)) throw new Error("Missing or invalid job ID");
  console.log(JSON.stringify({ jobId }));
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
