// Fonts for the Studio theme, the same three the maintainer's class site uses:
// Familjen Grotesk (display), Atkinson Hyperlegible Next (body), Fragment Mono (data).
//
// The files come from @fontsource packages 5.3.1, all under the SIL Open Font License;
// the licences sit beside them. Extra ranges load only when a page needs them.
//
// next/font requires literal arguments, hence the repetition.
import localFont from "next/font/local";

const display = localFont({
  src: [
    { path: "./familjen-grotesk-latin-wght-normal.woff2", weight: "400 700", style: "normal" },
    { path: "./familjen-grotesk-latin-wght-italic.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-studio-display",
  display: "swap",
  preload: false,
  adjustFontFallback: "Arial",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

const displayExt = localFont({
  src: [
    { path: "./familjen-grotesk-latin-ext-wght-normal.woff2", weight: "400 700", style: "normal" },
    { path: "./familjen-grotesk-latin-ext-wght-italic.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-studio-display-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

const displayVietnamese = localFont({
  src: [
    { path: "./familjen-grotesk-vietnamese-wght-normal.woff2", weight: "400 700", style: "normal" },
    { path: "./familjen-grotesk-vietnamese-wght-italic.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-studio-display-vietnamese",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB",
    },
  ],
});

const body = localFont({
  src: [
    { path: "./atkinson-hyperlegible-next-latin-wght-normal.woff2", weight: "200 800", style: "normal" },
    { path: "./atkinson-hyperlegible-next-latin-wght-italic.woff2", weight: "200 800", style: "italic" },
  ],
  variable: "--font-studio-body",
  display: "swap",
  preload: false,
  adjustFontFallback: "Arial",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

const bodyExt = localFont({
  src: [
    { path: "./atkinson-hyperlegible-next-latin-ext-wght-normal.woff2", weight: "200 800", style: "normal" },
    { path: "./atkinson-hyperlegible-next-latin-ext-wght-italic.woff2", weight: "200 800", style: "italic" },
  ],
  variable: "--font-studio-body-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

const mono = localFont({
  src: "./fragment-mono-latin-400-normal.woff2",
  weight: "400",
  variable: "--font-studio-mono",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

const monoExt = localFont({
  src: "./fragment-mono-latin-ext-400-normal.woff2",
  weight: "400",
  variable: "--font-studio-mono-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

export const fontVariables = [display, displayExt, displayVietnamese, body, bodyExt, mono, monoExt]
  .map((font) => font.variable)
  .join(" ");
