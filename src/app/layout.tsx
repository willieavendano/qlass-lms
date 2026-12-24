import type { Metadata } from "next";
import "@/styles/tokens.css";
import "./globals.css";
import { fontVariables } from "./fonts";
import { Providers } from "@/components/providers";
import { AppHeader } from "@/components/layout/app-header";

// Compared inline so the bundler drops this branch when the flag is off.
const exploration =
  process.env.NEXT_PUBLIC_DESIGN_EXPLORATION === "1"
    ? (require("@/components/design/exploration") as typeof import("@/components/design/exploration"))
    : null;

export const metadata: Metadata = {
  title: {
    default: "Qlass — Open-source classroom",
    template: "%s | Qlass",
  },
  description:
    "Self-hostable learning management system for educators. Classes, assignments, grading, and more.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const theme = exploration?.activeTheme();
  const fonts = exploration
    ? `${fontVariables} ${exploration.themeFontVariables}`.trim()
    : fontVariables;
  return (
    <html lang="en" className={fonts} data-theme={theme} suppressHydrationWarning>
      <body className="min-h-screen">
        <Providers>
          <AppHeader />
          <main>{children}</main>
          {exploration && <exploration.DesignSwitcher initial={theme} />}
        </Providers>
      </body>
    </html>
  );
}
