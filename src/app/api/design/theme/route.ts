import { notFound } from "next/navigation";
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, knownTheme } from "@/lib/design-themes";

/**
 * Saves the theme from a `?theme=<slug>` link, then returns to that page without
 * the parameter. next.config.mjs sends such links here, so the page is rendered
 * once, already in the right theme.
 */
export function GET(request: Request) {
  if (process.env.NEXT_PUBLIC_DESIGN_EXPLORATION !== "1") notFound();

  const params = new URL(request.url).searchParams;
  const theme = knownTheme(params.get("theme"));
  const path = params.get("next") ?? "/";
  params.delete("theme");
  params.delete("next");

  // Same-site paths only: "//host" and "/\host" would leave the site.
  const safe = /^\/(?![/\\])/.test(path) ? path : "/";
  const query = params.toString();
  return new Response(null, {
    status: 307,
    headers: {
      Location: encodeURI(safe) + (query ? `?${query}` : ""),
      "Set-Cookie": `${THEME_COOKIE}=${theme}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax`,
      "Cache-Control": "no-store",
    },
  });
}
