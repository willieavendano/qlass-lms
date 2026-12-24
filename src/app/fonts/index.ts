// Qlass's own fonts, checked in so builds never download anything.
//
// The Fraunces and DM Serif Display files are the ones Google Fonts serves, split
// the same way: a basic Latin file that is preloaded, and extra ranges that load
// only when a page contains those characters. Licences sit beside the files.
//
// next/font requires literal arguments, hence the repetition.
import localFont from "next/font/local";

const fraunces = localFont({
  src: [
    { path: "./fraunces/fraunces-latin.woff2", weight: "400 700", style: "normal" },
    { path: "./fraunces/fraunces-latin-italic.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-fraunces",
  display: "swap",
  adjustFontFallback: "Times New Roman",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

const frauncesExt = localFont({
  src: [
    { path: "./fraunces/fraunces-latin-ext.woff2", weight: "400 700", style: "normal" },
    { path: "./fraunces/fraunces-latin-ext-italic.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-fraunces-ext",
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

const frauncesVietnamese = localFont({
  src: [
    { path: "./fraunces/fraunces-vietnamese.woff2", weight: "400 700", style: "normal" },
    { path: "./fraunces/fraunces-vietnamese-italic.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-fraunces-vietnamese",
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

const dmSerif = localFont({
  src: [
    { path: "./dm-serif-display/dm-serif-display-latin.woff2", weight: "400", style: "normal" },
    { path: "./dm-serif-display/dm-serif-display-latin-italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-dm-serif",
  display: "swap",
  adjustFontFallback: "Times New Roman",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

const dmSerifExt = localFont({
  src: [
    { path: "./dm-serif-display/dm-serif-display-latin-ext.woff2", weight: "400", style: "normal" },
    { path: "./dm-serif-display/dm-serif-display-latin-ext-italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-dm-serif-ext",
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

const geistSans = localFont({
  src: "./GeistVF.woff",
  variable: "--font-geist-sans",
  weight: "100 900",
});

const geistMono = localFont({
  src: "./GeistMonoVF.woff",
  variable: "--font-geist-mono",
  weight: "100 900",
});

/** Class names that define the --font-* source variables used in tokens.css. */
export const fontVariables = [
  fraunces,
  frauncesExt,
  frauncesVietnamese,
  dmSerif,
  dmSerifExt,
  geistSans,
  geistMono,
]
  .map((font) => font.variable)
  .join(" ");
