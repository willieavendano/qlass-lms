# Design explorations

This branch lets you flip the real app between several visual directions. A direction
("theme") is CSS only: it redefines variables and adds scoped rules, and never touches
component markup. With the flag off, the app looks and behaves as it does on `main`.

## Turn it on

You need a local PostgreSQL. In `.env.local`, with `.env` as a symlink to it, set the
usual variables from `.env.example`, using a loopback database and
`NEXTAUTH_URL=http://localhost:3110`. Then:

```bash
npm ci && npm run db:generate
npm run db:migrate:deploy && npm run db:seed
node --env-file=.env scripts/design-fixtures.mjs   # invented classwork, submissions, records
NEXT_PUBLIC_DESIGN_EXPLORATION=1 npm run dev -- -p 3110
```

- The button in the bottom-left corner switches theme and light/dark on any page.
- `?theme=<slug>` on any page URL does the same, for links. `?theme=default` goes back.
- `/design` shows every component and role in one place.
- Sign in as `teacher@qlass.local`, `student@qlass.local` or `admin@qlass.local`,
  password `password123`.

The flag is read when the app is built, so a production build needs it at build time:
`NEXT_PUBLIC_DESIGN_EXPLORATION=1 npm run build`. Never set it in production.

## Compare themes

With the app running:

```bash
node scripts/design-shots.mjs                    # everything, about a minute on a built app
node scripts/design-shots.mjs --theme studio     # one theme
node scripts/design-shots.mjs --base http://localhost:3111
open ~/.local/share/qlass-dev/design-shots/index.html
```

It captures ten screens at 1440px and 390px in light and dark, and rebuilds the contact
sheet from whatever images exist. It exits with an error if a page logs a console error,
requests anything from another site, or renders in the wrong theme. It uses the installed
Google Chrome; `DESIGN_CHROME=/path/to/chrome` picks another.

To check that a change to shared code left the default look alone, capture a build of each
version with the flag **off**, then diff them:

```bash
node scripts/design-shots.mjs --baseline before
node scripts/design-shots.mjs --baseline after
node scripts/design-shots.mjs --compare before after
```

The Stream and Unit Builder screens can differ slightly between runs of the same build.
Capture those again before believing a difference.

## Edit a theme

Each theme owns two places, and nothing else needs to change:

- `src/styles/themes/<slug>.css`
- `src/app/fonts/<slug>/`: `index.ts`, the `.woff2` files and their licence

Because no shared file is involved, themes written on separate branches merge cleanly.
`npx vitest run src/styles` checks the scoping, colour formats, remote URLs and licences.

```css
html[data-theme="studio"] {
  --teal-700: 30, 64, 175;
  --radius: 0.25rem;
}
html.dark[data-theme="studio"] {
  --slate-900: 24, 24, 27;
}
html[data-theme="studio"] .font-display {
  letter-spacing: 0;
}
```

- **Light values carry into dark mode** until the dark block overrides them.
- **Fonts:** load them in `index.ts` with `next/font/local` and `preload: false`, then point
  a role at the variable. The comment in each `index.ts` shows how.
- **Plain CSS only:** no `@apply`, `@layer`, `@import` or `@font-face`. Prefix keyframes
  with the slug.

To add a theme: add it to `src/styles/themes/registry.json`, create the two places above,
and import both in `src/components/design/exploration.tsx`.

## Tokens

Defaults and comments are in `src/styles/tokens.css`. Watch the colour formats: the wrong
one makes the colour disappear.

| Token | Format | Controls |
| --- | --- | --- |
| `--slate-*`, `--teal-*`, `--amber-*`, `--red-*` (50 to 950) | `15, 118, 110` | Every Tailwind colour the app uses |
| `--surface` | `255 255 255` | `bg-white`: cards, inputs, header in light mode |
| `--on-accent` | `255 255 255` | `text-white`: filled buttons, banners, dark-mode landing headline |
| `--background`, `--foreground`, `--muted` | `40 33% 97%` | Page, body text, landing page band |
| `--border-default` | `15, 118, 110` | Borders with no colour class: tables, plain panels |
| `--focus-ring`, `--focus-ring-dark` | `15, 118, 110` | `ring-teal-600` and `dark:ring-teal-400`. Many elements have only the first, in both modes |
| `--focus-ring-width`, `--focus-ring-offset` | length | Focus ring |
| `--selection-background`, `--selection-foreground` | `15, 118, 110` | Selected text |
| `--scrollbar-thumb` | any colour | Scrollbars |
| `--font-body`, `--font-display`, `--font-mono`, `--font-accent` | font stack | Text; headings; IDs, codes and section numbers; the landing page's "classroom OS" only |
| `--radius` | length | Sets `sm`, `md`, `lg` (controls) and `2xl` (cards). At `0`, `2xl` is still 6px |
| `--radius-xs`, `-sm`, `-md`, `-lg`, `-xl`, `-2xl`, `-full` | length | One step each. `full` covers badges and avatars |
| `--shadow-soft`, `--shadow-card`, `--shadow-lifted` | box-shadow | Controls; cards; hover. Use `0 0 #0000` for none, never `none` |
| `--banner-text-shadow` | drop-shadow arguments | Class name on its banner |
| `--brand-gradient` | image | Logo tile, sign-in tile, rail on Stream posts |
| `--page-image`, `--page-image-size`, `-position`, `-repeat`, `-attachment` | background | Page background |
| `--grain-image`, `--grain-size`, `--grain-opacity` | background | Texture over the page |

For density, set `font-size` on the `html` selector: spacing and type are in `rem`, so the
whole interface scales. Text sized in pixels (9 to 15px labels) does not.

### What each shade is for

The same shade often does different jobs in light and dark, so set both blocks.

| Job | Light | Dark |
| --- | --- | --- |
| Main action fill, under `--on-accent` | teal 700, hover 800 | teal 600, hover 500 |
| Links and active states | teal 700 and 800 | teal 300 and 400 |
| Positive tint and its text | teal 50 and 100; text 700 and 800 | teal 900 and 950; text 200 to 400 |
| Secondary text | slate 500 and 600 | slate 300 and 400, plus slate 500 where no dark class exists |
| Placeholders and quiet icons | slate 400 | slate 400 |
| Card and input surface | `--surface` | slate 900; header slate 950 |
| Quiet fill | slate 50 and 100 | slate 800 |
| Borders | slate 200; controls 300 | slate 800; controls 700 |
| Hidden drafts, due dates, warnings | amber 50 and 100; text 700 and 800 | amber 900 and 950; text 200 to 400 |
| Destructive button | amber 600, hover 700 | the same |
| Errors | red 50; text 600 and 700 | red 950; text 300 and 400 |

### Useful selectors

| Selector | Matches |
| --- | --- |
| `[data-class-banner]` | Class banners: `"page"` in a class, `"card"` on the class list. The teacher's colour is in `--banner-color` |
| `.eyebrow`, `.eyebrow::before` | Small capitals label and the rule before it |
| `.font-display` | Every display-face heading |
| `.rounded-2xl.border` | Cards and empty states |
| `nav[aria-label="Class sections"] a[aria-current="page"]` | Active class tab |
| `body > header` | App header |
| `main table`, `main th` | Data tables |

The banner gradient is an inline style, so replacing it takes `!important`:

```css
html[data-theme="studio"] [data-class-banner] {
  background: var(--banner-color) !important;
}
```

## Rules for theme authors

1. CSS only, fully scoped to your `data-theme`. No markup, class name or behaviour changes.
2. Text meets WCAG AA (4.5:1, or 3:1 for large text) and control edges and icons that carry
   meaning reach 3:1, in light and dark.
3. Focus is always visible, including on plain links, selects and the student list in
   grading, which rely on the browser's own outline.
4. Never rely on colour alone. Keep "Hidden" and "Posted" distinct in more than hue.
5. Respect `prefers-reduced-motion` for any motion you add.
6. Fonts are self-hosted under an open licence, with the licence file beside them. No
   requests to other sites.
7. Banners must stay readable on any teacher-chosen colour.

## What CSS cannot change here

- Layout, order, wording, icons and which component appears where.
- The class colours, which are stored per class. A theme can only restyle around them.
- Classes that share a utility. A theme sees `.rounded-lg`, not "button", so target
  controls by element or by their combination of classes, and check `/design`.
- Whether an element uses the display face. Admin, settings, import and assignment pages
  use bold body text for headings. Selecting `main h1, main h2` reaches them.
- Printable lesson packets, whose sheet keeps the default palette so it is always dark ink
  on white. Its fonts and corners still follow the theme.
- Emails, which use their own inline colours.
- Native parts: select menus, date pickers and checkboxes, beyond `accent-color`.

## Audit of the current look

Taken from `main` at `56b11bb`, before this branch.

**Colour.** Four Tailwind families, counted as class uses: slate about 520, teal 200, amber
70, red 60. No other family appears. `bg-white` had 27 uses and `text-white` 10. Literal
colours in the interface were limited to the page glow, the brand gradient, the scrollbar,
the default banner colour `#0d9488`, and the print stylesheet. `--primary`, `--accent` and
`--primary-foreground` were defined but never used; they are gone.

**Type.** Geist Sans for body text; Fraunces for display (37 uses); Geist Mono for IDs,
codes and small labels (45); DM Serif Display once, in the landing headline. Fraunces and
DM Serif Display were downloaded from Google during each build. They are now checked in as
the same files.

**Shape and depth.** One `--radius` of 12px drove four of the corner sizes, while `rounded`
and `rounded-xl` were fixed. Three custom shadows: soft, card, lifted.

**Page.** A teal glow at the top, an ochre glow bottom-right, and an SVG noise layer.

**Banners.** Each class stores one colour, chosen by the teacher. The gradient is written
inline from it in `class-banner.tsx` and again, slightly differently, in the class list.

**Dark mode is reachable.** It follows the operating system by default, and signed-in users
have a toggle in the header. Signed-out visitors have no toggle.

**Worth knowing:**

- Contrast below AA today: white on the amber destructive button (3.2:1), white on the
  dark-mode main button (3.7:1), white on the notification count (2.2:1), placeholders
  (2.6:1), slate 500 on dark cards (3.8:1), and control borders (1.5:1).
- Much secondary text has no dark variant, so it stays slate 500 in dark mode.
  A theme can fix that by lightening `--slate-500` in its dark block.
- "Destructive" buttons are amber, which is also the colour of hidden drafts and due dates.
- Page headings use three treatments: Fraunces 30px, and Geist bold at 24px or 20px.
- Several forms use bare `textarea` and `select` elements, not the shared components.
- At 390px wide, the class list scrolls sideways by 26px and grading by 182px.
- Nothing honours `prefers-reduced-motion`.
- There is no dialog component. The one on `/design` shows what one would look like.
