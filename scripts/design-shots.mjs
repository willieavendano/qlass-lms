// Capture the same screens under every registered theme and build a contact sheet.
//
//   node scripts/design-shots.mjs                       every theme, both modes and widths
//   node scripts/design-shots.mjs --theme studio        one theme (repeatable; "default" works too)
//   node scripts/design-shots.mjs --screen stream       one screen (repeatable)
//   node scripts/design-shots.mjs --sheet               rebuild index.html from existing images
//   node scripts/design-shots.mjs --baseline main       today's look, for an app running with the flag OFF
//   node scripts/design-shots.mjs --compare main branch pixel-diff two baselines
//
// Options: --base http://localhost:3110   --out ~/.local/share/qlass-dev/design-shots
//
// Needs a running app on loopback, `npm run db:seed` and scripts/design-fixtures.mjs.
// Uses the installed Google Chrome; set DESIGN_CHROME to use another executable.
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: "string", default: "http://localhost:3110" },
    out: { type: "string", default: join(homedir(), ".local/share/qlass-dev/design-shots") },
    theme: { type: "string", multiple: true },
    screen: { type: "string", multiple: true },
    baseline: { type: "string" },
    compare: { type: "boolean", default: false },
    sheet: { type: "boolean", default: false },
  },
});
const OUT = resolve(opt.out);
const BASE = new URL(opt.base).origin;
if (!["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)) {
  throw new Error("Only point this at an app running on this machine.");
}

const registry = JSON.parse(
  await readFile(new URL("../src/styles/themes/registry.json", import.meta.url), "utf8")
);
const THEMES = [{ slug: "default", label: "Default" }, ...registry];
const MODES = ["light", "dark"];
const WIDTHS = [1440, 390];

// `ready` is the text or selector that proves the client fetch finished.
const SCREENS = [
  { id: "landing", label: "Landing", path: () => "/", ready: "text=Self-host in under 5 minutes" },
  { id: "sign-in", label: "Sign in", path: () => "/login", ready: "#email" },
  { id: "classes", label: "Class list", as: "teacher", path: () => "/dashboard", ready: "article" },
  { id: "stream", label: "Class stream", as: "teacher", path: (c) => `/class/${c}/stream`, ready: "text=Share an announcement" },
  { id: "classwork", label: "Classwork, with a hidden draft", as: "teacher", path: (c) => `/class/${c}/classwork`, ready: "text=Design a crash cushion" },
  {
    id: "unit-builder",
    label: "Unit Builder",
    as: "teacher",
    path: (c) => `/class/${c}/classwork`,
    ready: "text=Design a crash cushion",
    act: async (page) => {
      await page.getByRole("button", { name: "Unit Builder" }).click();
      await page.getByRole("button", { name: /Forces and Newton/ }).click();
      await page.getByText("AI reviewer").waitFor();
    },
  },
  { id: "assignment-student", label: "Assignment, as a student", as: "student", path: (c) => `/class/${c}/assignments/design-cart`, ready: "text=Your work" },
  {
    id: "grading",
    label: "Grading",
    as: "teacher",
    path: (c) => `/class/${c}/assignments/design-cart/grade`,
    ready: "text=Juniper Voss",
    act: async (page) => {
      await page.getByRole("button", { name: /Tobin Marlowe/ }).click();
      await page.getByText("Return changes").waitFor();
    },
  },
  { id: "records", label: "Student and staff records", as: "admin", path: () => "/admin/records", ready: "text=Ottoline Brask" },
  { id: "design", label: "Specimen page", as: "teacher", path: () => "/design", ready: "[data-specimen] [aria-current=page]", explorationOnly: true },
];

const launch = () =>
  chromium.launch(
    process.env.DESIGN_CHROME ? { executablePath: process.env.DESIGN_CHROME } : { channel: "chrome" }
  );

if (opt.compare) await compare(...positionals);
else if (opt.sheet) await writeSheet();
else await capture();

async function signIn(browser, role) {
  const context = await browser.newContext({ baseURL: BASE });
  const { csrfToken } = await (await context.request.get("/api/auth/csrf")).json();
  await context.request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email: `${role}@qlass.local`, password: "password123", json: "true" },
  });
  const session = await (await context.request.get("/api/auth/session")).json();
  if (!session.user) throw new Error(`Could not sign in as ${role}. Did you run npm run db:seed?`);
  const state = await context.storageState();
  let classId;
  if (role === "teacher") {
    const { classes } = await (await context.request.get("/api/classes")).json();
    classId = classes.find((c) => c.name === "Physics")?.id;
  }
  await context.close();
  return { state, classId };
}

// Repeat until two frames match, so late fetches and transitions never reach the sheet.
async function settledShot(page) {
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  let last;
  for (let i = 0; i < 12; i += 1) {
    const frame = await page.screenshot({ fullPage: true, animations: "disabled" });
    if (last?.equals(frame)) return frame;
    last = frame;
    await page.waitForTimeout(120);
  }
  throw new Error("the page never settled");
}

async function capture() {
  const wanted = opt.baseline ? ["default"] : opt.theme ?? THEMES.map((t) => t.slug);
  for (const slug of wanted) {
    if (!THEMES.some((t) => t.slug === slug)) throw new Error(`No registered theme called "${slug}".`);
  }
  const screens = SCREENS.filter(
    (s) => (!opt.screen || opt.screen.includes(s.id)) && !(opt.baseline && s.explorationOnly)
  );

  const browser = await launch();
  const users = {};
  for (const role of ["teacher", "student", "admin"]) users[role] = await signIn(browser, role);
  const classId = users.teacher.classId;

  const jobs = wanted.flatMap((theme) =>
    MODES.flatMap((mode) => WIDTHS.flatMap((width) => screens.map((screen) => ({ theme, mode, width, screen }))))
  );
  const problems = [];
  let done = 0;
  let next = 0;

  async function shoot({ theme, mode, width, screen }) {
    const where = `${theme} ${mode}-${width} ${screen.id}`;
    const context = await browser.newContext({
      baseURL: BASE,
      viewport: { width, height: width > 600 ? 900 : 844 },
      colorScheme: mode,
      reducedMotion: "reduce",
      storageState: screen.as && users[screen.as].state,
    });
    try {
      await context.addInitScript((m) => localStorage.setItem("theme", m), mode);
      if (!opt.baseline) {
        await context.addCookies([{ name: "qlass-design-theme", value: theme, url: BASE }]);
      }
      const page = await context.newPage();
      page.on("console", (m) => m.type() === "error" && problems.push(`${where}: ${m.text()}`));
      page.on("pageerror", (e) => problems.push(`${where}: ${e.message}`));
      page.on("request", (r) => {
        if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== BASE) problems.push(`${where}: remote request ${r.url()}`);
      });
      await page.goto(screen.path(classId), { waitUntil: "networkidle" });
      await page.locator(screen.ready).first().waitFor();
      await screen.act?.(page);
      const applied = await page.evaluate(() => document.documentElement.dataset.theme ?? "default");
      if (applied !== theme) problems.push(`${where}: page rendered as "${applied}"`);
      await page.addStyleTag({ content: "[data-design-switcher]{display:none!important} *{caret-color:transparent!important}" });
      await page.evaluate(async () => {
        document.activeElement?.blur();
        await document.fonts.ready;
      });
      await page.mouse.move(0, 0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (overflow > 0) console.warn(`  note: ${where} scrolls sideways by ${overflow}px`);
      const dir = opt.baseline
        ? join(OUT, "_baselines", opt.baseline, `${mode}-${width}`)
        : join(OUT, theme, `${mode}-${width}`);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, `${screen.id}.png`), await settledShot(page));
    } catch (e) {
      problems.push(`${where}: ${e.message.split("\n")[0]}`);
    } finally {
      await context.close();
      done += 1;
      if (done % 20 === 0 || done === jobs.length) console.log(`${done}/${jobs.length}`);
    }
  }

  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (jobs.length > next) await shoot(jobs[next++]);
    })
  );
  await browser.close();
  if (!opt.baseline) await writeSheet();
  if (problems.length) {
    console.error(`\n${problems.length} problem(s):\n${[...new Set(problems)].join("\n")}`);
    process.exitCode = 1;
  } else console.log("No console errors, page errors or remote requests.");
}

async function compare(a, b) {
  if (!a || !b) throw new Error("Usage: --compare <baseline> <baseline>");
  const browser = await launch();
  const page = await browser.newPage();
  const root = (name) => join(OUT, "_baselines", name);
  let changed = 0;
  let total = 0;
  for (const variant of await readdir(root(a))) {
    for (const file of await readdir(join(root(a), variant))) {
      const data = async (name) =>
        `data:image/png;base64,${(await readFile(join(root(name), variant, file))).toString("base64")}`;
      const result = await page.evaluate(async ([x, y]) => {
        const load = async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height);
        };
        const [p, q] = [await load(x), await load(y)];
        if (p.width !== q.width || p.height !== q.height) {
          return { size: `${p.width}x${p.height} vs ${q.width}x${q.height}` };
        }
        let pixels = 0;
        let max = 0;
        let box = [Infinity, Infinity, -1, -1];
        for (let i = 0; i < p.data.length; i += 4) {
          const d = Math.max(...[0, 1, 2].map((k) => Math.abs(p.data[i + k] - q.data[i + k])));
          if (!d) continue;
          pixels += 1;
          max = Math.max(max, d);
          const [px, py] = [(i / 4) % p.width, Math.floor(i / 4 / p.width)];
          box = [Math.min(box[0], px), Math.min(box[1], py), Math.max(box[2], px), Math.max(box[3], py)];
        }
        return { pixels, max, box };
      }, [await data(a), await data(b)]);
      total += 1;
      if (result.size || result.pixels) {
        changed += 1;
        console.log(
          `${variant}/${file}: ${result.size ?? `${result.pixels} px differ, largest channel change ${result.max}/255, within [${result.box}]`}`
        );
      }
    }
  }
  await browser.close();
  console.log(`${total - changed} of ${total} screens are pixel-identical.`);
  if (changed) process.exitCode = 1;
}

async function writeSheet() {
  // Width and height from the PNG header, so lazy images do not move the page.
  const size = (src) => {
    const header = Buffer.alloc(24);
    const file = openSync(join(OUT, src), "r");
    readSync(file, header, 0, 24, 0);
    closeSync(file);
    return `width="${header.readUInt32BE(16)}" height="${header.readUInt32BE(20)}"`;
  };
  const themes = THEMES.filter((t) => existsSync(join(OUT, t.slug)));
  const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const cell = (screen, theme) =>
    MODES.flatMap((mode) =>
      WIDTHS.map((width) => {
        const src = `${theme.slug}/${mode}-${width}/${screen.id}.png`;
        return existsSync(join(OUT, src))
          ? `<a data-view="${mode}-${width}" href="${src}" target="_blank"><img loading="lazy" ${size(src)} src="${src}" alt="${escape(`${screen.label}, ${theme.label}, ${mode}, ${width} pixels wide`)}"></a>`
          : `<p data-view="${mode}-${width}">Not captured</p>`;
      })
    ).join("");
  const radio = (name, value, label, checked) =>
    `<label><input type="radio" name="${name}" value="${value}"${checked ? " checked" : ""}>${label}</label>`;
  const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Qlass design directions</title>
<style>
:root{color-scheme:light dark;--line:light-dark(#d4d4d4,#404040);--page:light-dark(#f2f2f2,#1b1b1b)}
*{box-sizing:border-box}
body{margin:0;font:15px/1.4 system-ui,sans-serif;background:var(--page)}
header{position:sticky;top:0;z-index:2;background:var(--page);border-bottom:1px solid var(--line);padding:12px 20px 0}
h1{font-size:17px;margin:0}
.bar{display:flex;flex-wrap:wrap;gap:8px 24px;align-items:center}
fieldset{border:0;padding:0;margin:0;display:flex;gap:12px}
legend{float:left;margin-right:12px;font-weight:600}
nav{display:flex;flex-wrap:wrap;gap:4px 14px;margin:8px 0}
.cols{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:16px}
header .cols{font-weight:600;padding:6px 0}
section{padding:20px;scroll-margin-top:120px}
h2{font-size:15px;margin:0 0 10px}
.cols a{display:block;max-height:78vh;overflow:auto;border:1px solid var(--line);background:#fff}
.cols img{display:block;width:100%;height:auto}
[data-view]{display:none!important}
${MODES.flatMap((m) => WIDTHS.map((w) => `body[data-mode="${m}"][data-width="${w}"] [data-view="${m}-${w}"]`)).join(",")}{display:block!important}
:focus-visible{outline:3px solid #2563eb;outline-offset:2px}
</style>
<body data-mode="light" data-width="1440" style="--n:${themes.length}">
<header><div class="bar"><h1>Qlass design directions</h1>
<form class="bar"><fieldset><legend>Mode</legend>${MODES.map((m, i) => radio("mode", m, m, !i)).join("")}</fieldset>
<fieldset><legend>Width</legend>${WIDTHS.map((w, i) => radio("width", w, `${w}px`, !i)).join("")}</fieldset></form></div>
<nav aria-label="Screens">${SCREENS.map((s) => `<a href="#${s.id}">${escape(s.label)}</a>`).join("")}</nav>
<div class="cols">${themes.map((t) => `<div>${escape(t.label)}</div>`).join("")}</div></header>
${SCREENS.map((s) => `<section id="${s.id}"><h2>${escape(s.label)}</h2><div class="cols">${themes.map((t) => `<div>${cell(s, t)}</div>`).join("")}</div></section>`).join("\n")}
<script>
const form=document.forms[0];
const apply=()=>{for(const [k,v] of new FormData(form))document.body.dataset[k]=v};
form.addEventListener("change",apply);apply();
</script></body></html>`;
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "index.html"), html);
  console.log(`Contact sheet: ${join(OUT, "index.html")}`);
}
