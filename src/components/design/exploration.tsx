// Loaded by the root layout only when NEXT_PUBLIC_DESIGN_EXPLORATION=1, so none of
// these stylesheets, fonts or scripts reach a normal build.
import { cookies } from "next/headers";
import "@/styles/themes/studio.css";
import "@/styles/themes/classroom.css";
import "@/styles/themes/registrar.css";
import { fontVariables as studio } from "@/app/fonts/studio";
import { fontVariables as classroom } from "@/app/fonts/classroom";
import { fontVariables as registrar } from "@/app/fonts/registrar";
import { DEFAULT_THEME, THEME_COOKIE, knownTheme } from "@/lib/design-themes";

export { DesignSwitcher } from "./design-switcher";

export const themeFontVariables = [studio, classroom, registrar].filter(Boolean).join(" ");

/** The value for <html data-theme>, or undefined for the default look. */
export function activeTheme(): string | undefined {
  const theme = knownTheme(cookies().get(THEME_COOKIE)?.value);
  return theme === DEFAULT_THEME ? undefined : theme;
}
