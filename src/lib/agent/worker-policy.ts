import type { ResolvedAiConfig } from "@/lib/ai";

export function validateWorkerProvider(cfg: ResolvedAiConfig): string | null {
  if (cfg.provider !== "openai-compatible") return null;
  const allowed = (process.env.UNIT_WORKER_ALLOWED_BASE_URLS ?? "").split(",").map((url) => url.trim());
  try {
    const url = new URL(cfg.baseUrl ?? "");
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password && !url.search && !url.hash &&
      allowed.includes(url.href)
    ) return null;
  } catch {
    // Return a public configuration error without exposing endpoint details.
  }
  return "This compatible provider URL is not approved for the unit worker.";
}
