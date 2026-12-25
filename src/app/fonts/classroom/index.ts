// Fonts for the Classroom theme, both under the SIL Open Font License (licences beside
// the files). Taken from the matching @fontsource-variable packages, split into a basic
// Latin file and an extra range that loads only when a page contains those characters.
//
//   Gabarito       headings. Naipe Foundry drew it for an online learning platform.
//   Radio Canada   everything else. Drawn for the public broadcaster; its figures are
//                  one width by default, so points and IDs line up without a monospace.
import localFont from "next/font/local";

const gabarito = localFont({
  src: "./gabarito-latin.woff2",
  variable: "--font-classroom-display",
  weight: "400 900",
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

const gabaritoExt = localFont({
  src: "./gabarito-latin-ext.woff2",
  variable: "--font-classroom-display-ext",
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

const radioCanada = localFont({
  src: "./radio-canada-latin.woff2",
  variable: "--font-classroom-body",
  weight: "300 700",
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

const radioCanadaExt = localFont({
  src: "./radio-canada-latin-ext.woff2",
  variable: "--font-classroom-body-ext",
  weight: "300 700",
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

export const fontVariables = [gabarito, gabaritoExt, radioCanada, radioCanadaExt]
  .map((font) => font.variable)
  .join(" ");
