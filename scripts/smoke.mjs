// Read-only smoke check of a deployed Qlass. Sends anonymous GET requests only.
//
//   SMOKE_URL=https://your-domain.example node scripts/smoke.mjs
//
// VERCEL_AUTOMATION_BYPASS_SECRET (optional) passes Vercel Deployment Protection.
// Output omits the URL and response bodies, because CI logs can be public.
const base = new URL(process.env.SMOKE_URL ?? "");
const local = ["localhost", "127.0.0.1"].includes(base.hostname);
if (base.protocol !== "https:" && !local) throw new Error("SMOKE_URL must use https");

const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const headers = bypass ? { "x-vercel-protection-bypass": bypass } : {};

const checks = [
  ["liveness", "/api/health", async (res) => res.status === 200 && (await res.json()).ok === true],
  // Exact keys: queue details must never reach an anonymous caller.
  ["readiness", "/api/ready", async (res) => res.status === 200 && (await res.text()) === '{"ready":true}'],
  ["home page", "/", (res) => res.status === 200],
  ["sign-in page", "/login", (res) => res.status === 200],
  ["dashboard needs a session", "/dashboard", (res) =>
    // The app's own sign-in, not a redirect to a hosting provider's login wall.
    res.status === 307 && new URL(res.headers.get("location"), base).pathname === "/api/auth/signin"],
  ["class data needs a session", "/api/classes", (res) => [307, 401].includes(res.status)],
  // 503 means CRON_SECRET is not configured, which also refuses everyone.
  ["worker trigger needs its secret", "/api/cron/unit-worker", (res) => [403, 503].includes(res.status)],
];

let failed = 0;
for (const [name, path, passes] of checks) {
  let status = "no response";
  let ok = false;
  try {
    const res = await fetch(new URL(path, base), {
      headers, redirect: "manual", signal: AbortSignal.timeout(20_000),
    });
    status = res.status;
    ok = await passes(res);
  } catch {
    // Report the check, not the error, which can contain the URL.
  }
  if (!ok) failed += 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${name} (${status})`);
}
if (failed) process.exitCode = 1;
