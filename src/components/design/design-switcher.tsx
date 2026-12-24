"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import {
  DEFAULT_THEME,
  DESIGN_THEMES,
  THEME_COOKIE,
  THEME_COOKIE_MAX_AGE,
} from "@/lib/design-themes";
import styles from "./design-switcher.module.css";

const MODES = ["light", "dark", "system"] as const;

/** Floating control for comparing themes. Its styling ignores the active theme. */
export function DesignSwitcher({ initial = DEFAULT_THEME }: { initial?: string }) {
  const [theme, setTheme] = useState(initial);
  const [open, setOpen] = useState(false);
  // The saved mode is only known in the browser, so read it after hydration.
  const [mounted, setMounted] = useState(false);
  const { theme: mode, setTheme: setMode } = useTheme();
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  // Switching is a CSS change only, so half-typed forms survive it.
  function choose(slug: string) {
    if (slug === DEFAULT_THEME) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = slug;
    document.cookie = `${THEME_COOKIE}=${slug}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax`;
    setTheme(slug);
  }

  const label = DESIGN_THEMES.find((t) => t.slug === theme)?.label;

  return (
    <div
      ref={root}
      className={styles.root}
      data-design-switcher
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        setOpen(false);
        toggle.current?.focus();
      }}
    >
      {open && (
        <div className={styles.panel} id="design-switcher-panel">
          <div role="group" aria-label="Design theme" className={styles.themes}>
            {DESIGN_THEMES.map((t) => (
              <button
                key={t.slug}
                type="button"
                aria-pressed={t.slug === theme}
                onClick={() => choose(t.slug)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Colour mode" className={styles.modes}>
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mounted && m === mode}
                onClick={() => setMode(m)}
              >
                {m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>
          <Link href="/design" onClick={() => setOpen(false)}>
            Specimen page
          </Link>
        </div>
      )}
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-controls={open ? "design-switcher-panel" : undefined}
        onClick={() => setOpen(!open)}
      >
        Theme: {label}
      </button>
    </div>
  );
}
