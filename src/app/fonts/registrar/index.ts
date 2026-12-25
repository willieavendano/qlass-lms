// Fonts for the Registrar theme, taken unmodified from the @fontsource-variable packages.
//
//   Besley           headings   a Clarendon, the slab once used for ledgers and certificates
//   Public Sans      text       drawn for government forms; tailed l, tabular figures
//   Source Code Pro  data       dotted zero, and distinct 1, l and I, for ids and join codes
//
// Extra ranges load only when a page contains those characters, so names such as
// Zoë Świątek stay in the theme's typeface. Nothing here is preloaded, because every
// other theme would download it too. next/font needs literal arguments, hence the
// repeated ranges.
import localFont from "next/font/local";

const display = localFont({
  src: "./besley-latin.woff2",
  variable: "--font-registrar-display",
  weight: "400 900",
  display: "swap",
  preload: false,
  adjustFontFallback: "Times New Roman",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

const displayExt = localFont({
  src: "./besley-latin-ext.woff2",
  variable: "--font-registrar-display-ext",
  weight: "400 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

const body = localFont({
  src: [
    { path: "./public-sans-latin.woff2", weight: "100 900", style: "normal" },
    { path: "./public-sans-latin-italic.woff2", weight: "100 900", style: "italic" },
  ],
  variable: "--font-registrar-body",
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
  src: "./public-sans-latin-ext.woff2",
  variable: "--font-registrar-body-ext",
  weight: "100 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

const bodyVietnamese = localFont({
  src: "./public-sans-vietnamese.woff2",
  variable: "--font-registrar-body-vietnamese",
  weight: "100 900",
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

const data = localFont({
  src: "./source-code-pro-latin.woff2",
  variable: "--font-registrar-data",
  weight: "200 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

export const fontVariables = [display, displayExt, body, bodyExt, bodyVietnamese, data]
  .map((font) => font.variable)
  .join(" ");
