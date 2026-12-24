import registry from "@/styles/themes/registry.json";

/** Visual directions offered while NEXT_PUBLIC_DESIGN_EXPLORATION=1. */
export const DEFAULT_THEME = "default";
export const DESIGN_THEMES = [{ slug: DEFAULT_THEME, label: "Default" }, ...registry];
export const THEME_COOKIE = "qlass-design-theme";
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function knownTheme(slug: string | null | undefined): string {
  return DESIGN_THEMES.some((theme) => theme.slug === slug) ? slug! : DEFAULT_THEME;
}
