import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import registry from "./registry.json";

const themesDir = "src/styles/themes";
const fontsDir = "src/app/fonts";
const read = (path: string) => readFileSync(path, "utf8");

const COMMAS = /^\d{1,3}, ?\d{1,3}, ?\d{1,3}$/;
const SPACES = /^\d{1,3} \d{1,3} \d{1,3}$/;
const HSL = /^[\d.]+(deg)? [\d.]+% [\d.]+%$/;
const REFERENCE = /^var\(--[\w-]+\)$/;

/** Which format a colour token needs, or undefined if it is not a channel token. */
function channelFormat(token: string) {
  if (/^--(surface|on-accent)$/.test(token)) return SPACES;
  if (/^--(background|foreground|muted)$/.test(token)) return HSL;
  if (
    /^--(slate|teal|amber|red)-\d+$/.test(token) ||
    /^--(border-default|focus-ring|focus-ring-dark|selection-(background|foreground))$/.test(token)
  ) {
    return COMMAS;
  }
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]
  );
}

describe.each(registry)("theme $slug", ({ slug }) => {
  const css = read(`${themesDir}/${slug}.css`);
  const root = postcss.parse(css);

  it("is scoped to its own data-theme", () => {
    const scope = new RegExp(`^html(\\.dark)?\\[data-theme="${slug}"\\]`);
    root.walkRules((rule) => {
      const parent = rule.parent as postcss.AtRule | undefined;
      if (parent?.type === "atrule" && parent.name.endsWith("keyframes")) return;
      for (const selector of rule.selectors) expect(selector).toMatch(scope);
    });
  });

  it("prefixes its keyframes and leaves fonts and imports to next/font", () => {
    root.walkAtRules((rule) => {
      expect(["import", "font-face", "tailwind", "apply", "layer"]).not.toContain(rule.name);
      if (rule.name.endsWith("keyframes")) expect(rule.params).toMatch(new RegExp(`^${slug}-`));
    });
  });

  it("loads nothing from another site", () => {
    root.walkDecls((decl) => {
      expect(decl.value).not.toMatch(/url\(\s*["']?(https?:)?\/\//i);
    });
  });

  it("writes colour tokens in the format tokens.css expects", () => {
    root.walkDecls(/^--/, (decl) => {
      const format = channelFormat(decl.prop);
      if (!format || REFERENCE.test(decl.value)) return;
      expect(`${decl.prop}: ${decl.value}`).toMatch(
        new RegExp(`: ${format.source.replace(/^\^/, "")}`)
      );
    });
  });

  it("ships a licence with its fonts", () => {
    const files = readdirSync(`${fontsDir}/${slug}`);
    expect(files).toContain("index.ts");
    if (files.some((file) => /\.(woff2?|ttf|otf)$/.test(file))) {
      expect(files.some((file) => /ofl|licen[cs]e/i.test(file))).toBe(true);
    }
  });

  it("is imported when exploration is on", () => {
    const exploration = read("src/components/design/exploration.tsx");
    expect(exploration).toContain(`@/styles/themes/${slug}.css`);
    expect(exploration).toContain(`@/app/fonts/${slug}`);
  });
});

describe("tokens", () => {
  const source = filesUnder("src").filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."));

  it("covers every palette family the app uses", () => {
    // A family missing here would ignore the active theme. Add it to tokens.css and
    // tailwind.config.ts.
    const other =
      /\b(?:bg|text|border|ring|from|via|to|divide|fill|stroke|outline|decoration|accent|placeholder|shadow)-(gray|zinc|neutral|stone|orange|yellow|lime|green|emerald|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+/g;
    const found = source.flatMap((file) =>
      Array.from(read(file).matchAll(other), (match) => `${file}: ${match[0]}`)
    );
    expect(found).toEqual([]);
  });

  it("never downloads fonts at build time", () => {
    expect(source.filter((file) => read(file).includes("next/font/google"))).toEqual([]);
    expect(existsSync(`${fontsDir}/fraunces/OFL.txt`)).toBe(true);
  });
});
