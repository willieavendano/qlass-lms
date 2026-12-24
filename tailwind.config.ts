import type { Config } from "tailwindcss";

// Every value below resolves to a variable in src/styles/tokens.css, which holds
// the defaults. Themes in src/styles/themes/ redefine those variables.
// The two notations are deliberate; see the note at the top of tokens.css.
const channel = (name: string) => `rgba(var(--${name}), <alpha-value>)`;
const white = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const family = (name: string) =>
  Object.fromEntries(SHADES.map((shade) => [shade, channel(`${name}-${shade}`)]));

const config: Config = {
  darkMode: ["class"],
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        slate: family("slate"),
        teal: family("teal"),
        amber: family("amber"),
        red: family("red"),
      },
      // "White" is two jobs: the surface behind content, and text on a filled colour.
      backgroundColor: { white: white("surface") },
      ringOffsetColor: { white: white("surface") },
      textColor: { white: white("on-accent") },
      ringColor: {
        teal: { 600: channel("focus-ring"), 400: channel("focus-ring-dark") },
      },
      ringWidth: { 2: "var(--focus-ring-width)" },
      ringOffsetWidth: { 2: "var(--focus-ring-offset)" },
      fontFamily: {
        sans: ["var(--font-body)"],
        mono: ["var(--font-mono)"],
        display: ["var(--font-display)"],
        "dm-serif": ["var(--font-accent)"],
      },
      borderRadius: {
        DEFAULT: "var(--radius-xs)",
        sm: "var(--radius-sm)",
        md: "var(--radius-md)",
        lg: "var(--radius-lg)",
        xl: "var(--radius-xl)",
        "2xl": "var(--radius-2xl)",
        full: "var(--radius-full)",
      },
      boxShadow: {
        soft: "var(--shadow-soft)",
        card: "var(--shadow-card)",
        lifted: "var(--shadow-lifted)",
      },
      dropShadow: { sm: "var(--banner-text-shadow)" },
      keyframes: {
        "fade-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
        "slide-up": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "fade-in": "fade-in 0.3s ease-out",
        "slide-up": "slide-up 0.35s cubic-bezier(0.16, 1, 0.3, 1)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
export default config;
