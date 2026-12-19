import { setTimeout as delay } from "node:timers/promises";
import { prisma } from "../src/lib/db";
import { processNextUnitRun } from "../src/lib/agent/worker";

async function main() {
  const options = process.argv.slice(2);
  const once = options.length === 1 && options[0] === "--once";
  if (options.length && !once) throw new Error("Usage: npm run worker -- [--once]");

  const shutdown = new AbortController();
  process.once("SIGTERM", () => shutdown.abort());
  process.once("SIGINT", () => shutdown.abort());

  do {
    try {
      const processed = await processNextUnitRun();
      if (once || shutdown.signal.aborted) break;
      if (processed) continue;
    } catch {
      console.error("[unit-worker] Could not process the queue");
      if (once) {
        process.exitCode = 1;
        break;
      }
    }
    await delay(2_000, undefined, { signal: shutdown.signal }).catch((error: Error) => {
      if (error.name !== "AbortError") throw error;
    });
  } while (!shutdown.signal.aborted);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
