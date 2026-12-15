# Design notes for varun-portfolio

Read this before changing anything. It records why the site looks and behaves the way it does, so a change can extend the system instead of fighting it.

## 1. What this site is

A personal portfolio for Varun Tripathi, positioned as an **AI/ML engineer**. It must never read as a product-manager portfolio. The blog write-ups are framed as "other work", not as a PM identity.

- Content source of truth: `D:\proj\portfolios\about\about_product.md` (mirrored into `src/data.ts`). Tech detail lives in `about_tech.md`.
- Stack: Vite, React 19, TypeScript, React Router 7, plain CSS (no Tailwind, no UI kit).
- Deploy target: Vercel. `vercel.json` rewrites everything except the resume PDF and `/assets` to `index.html`.
- Repo: `github.com/varuntripathi-029/portfolio_varun`, branch `main`.

### Content rules

- Position as AI/ML engineer. Do not add product-manager wording (PRD, north star, roadmap, "product case study") anywhere visible.
- No phone number on the site. Email, LinkedIn, GitHub and resume only.
- Hide the "details to be updated" placeholder for TIFIN until real content exists.
- Leadership is always the last section and is framed as college work.
- Section order is fixed by the user: Experience, Projects, Hackathons, Blogs, Leadership.
- Blogs keep only fintech studies plus MX_rating and Meesho. Spotify and Zomato were deliberately removed.

## 2. Reference and intent

Layout and interaction feel are modelled on `dhananjaychopra.in`: a rounded left sidebar with pill navigation, large outlined cards, and flat muted colored tiles with a device mockup bleeding off the right edge. We copy structure, rhythm and interaction ideas, never text or assets. Differences on purpose: dark theme, horizontal section pager, expandable cards, and screenshots of real deployed projects.

## 3. File map

| File | Role |
|---|---|
| `src/data.ts` | All content: profile, experience, skills, projects, hackathons, honors, blogs, leadership |
| `src/palette.ts` | Accent variables for cards and a hue list for chips |
| `src/App.tsx` | Shell, sidebar, theme toggle, reveal observer, pointer glow, routes |
| `src/Pager.tsx` | Horizontal section pager (the scroll behavior) |
| `src/Masonry.tsx` | Packs groups of expandable cards into the shortest slots so no blank space is left when cards open |
| `src/Search.tsx`, `src/searchEngine.ts` | In-browser semantic search overlay and its engine |
| `scripts/build-index.mjs` | Builds `public/search-index.json` (content chunks + embeddings) |
| `src/quant.ts` | The Paper Hands backtest engine (pure, tested by `npm run test:quant`) |
| `src/lab/Game.tsx`, `src/lab/charts.tsx` | Paper Hands, the "Would you hold?" game overlay and its two charts (play and reveal). See 9c and 9c2 |
| `src/lab/engine.ts`, `src/lab/format.ts` | The game's pure helpers (windows, signals from decisions, notes, events) and formatting. Tested by `npm run test:lab` |
| `scripts/fetch-nifty.mjs` | Downloads the Nifty 50 index-fund NAV history to `public/data/nifty50.json` |
| `src/components.tsx` | `Collapse`, `Timeline`, `ExpandCard`, `ExpandBanner`, `Shot`, `Reel`, `Words`, `PageHead` |
| `src/pages/*.tsx` | One component per section, plus `BlogPost` (the only separate route) |
| `src/styles.css` | Every style. Tokens at the top, later blocks override earlier ones |
| `public/shots/*.jpg` | Real screenshots used inside project and blog tiles |
| `public/varun.jpg` | Portrait, 480x600, 4:5, cropped around the face |
| `public/favicon.ico`, `favicon-16.png`, `favicon-32.png`, `apple-touch-icon.png` | The robot mascot, background cut out of the source art. The touch icon sits on a light backdrop because iOS paints transparency black |

## 4. Layout system

### Shell
`.shell` is a two-column grid: a fixed 158px sidebar and `.main`. On pager routes the shell is exactly one viewport tall (`.shell--pager`) and does not scroll. The blog post route (`/blogs/:slug`) is the only normal scrolling page.

### Sidebar
Rounded 28px panel, sticky, full height. Top group is section navigation; second group is outbound links (LinkedIn, GitHub, Resume, Copy email); the theme switch sits at the bottom. Each nav item has its own accent color that appears as a dot on hover and when active.

### One screen per section
This is the most important layout rule. Each section is one screen, because a scroll gesture moves to the next section (see section 5). Therefore:

- A section's default (collapsed) state must fit in the viewport. Sections are checked at roughly 870 to 950px viewport height.
- Tile heights come from the viewport: `--tile-h: clamp(210px, calc((100vh - 370px) / 2 - 56px), 320px)` for two rows, a similar formula for `.tiles-3`. If a new section or extra row is added, recompute so it still fits.
- Inside `.pager-panel` the gutter is overridden to 24px (`--gutter: 24px`) to buy vertical room.
- A section taller than the screen falls back to inner scrolling (see pager rules). That is a safety net, not a design goal.

### Grids

| Class | Where | Behavior |
|---|---|---|
| `.exp-grid` | Experience | Two columns `1.12fr / 1fr`. Row 1: hero card and a side stack (Now banner, Find me, Paper Hands). Row 2: Experience card and a right column with the toolbox card and the tech reel. Plain CSS grid; Experience is deliberately not masonry |
| `Masonry` (`.mason`) | Projects, Blogs, Hackathons | Absolutely positioned cards packed into the shortest available slot on a 6-unit grid, so opening cards never leaves a blank band or pushes a whole row down |

### Masonry (Projects, Blogs, Hackathons)

- **Tile layout is automatic.** `<Masonry>` with no `spans` derives the standard layout from the child count via `tileLayout(n)`: blocks of five (three narrow tiles over two wide ones), and a partial block is completed (1 card spans the row, 2 are wide, 3 are narrow, 4 are two rows of two). Projects, Blogs and Hackathons all use it, so they share one tile size (`--tile-h: 310px`, one-third and one-half widths). **To add a card, add a child; do not edit spans.** Pass `spans` only for a deliberately custom grid.
- `alt` lets an item fall back to a narrower span when that packs without a hole (the wide tiles 4 and 5 become a third each and slot under tiles 2 and 3 when tile 1 is open).
- Placement: for every aligned slot at every allowed width, take the leftmost one whose top is within 48 px of the highest, preferring the wider width. The 48 px tolerance keeps the designed order while collapsed and only reshuffles when a card genuinely grows.
- Every frame a card's height changes (a `ResizeObserver` per card), positions are recomputed from live heights, so neighbours follow the expanding card smoothly and return one by one as cards collapse. A change of column glides over `--expand-dur`; a change of width transitions the same way.
- Collapsed tiles share a height (`--tile-h: 310px` on `.pager-panel .mason`) so rows line up; the open state may grow past it.
- Below 1000 px everything stacks in one column.
- To use it for a new section: render the cards as direct children of `<Masonry spans={...}>` and style narrow/wide variants through `.mason-item[data-span='2'|'3']`, not `:nth-child`. `useSmoothLayout` ignores cards inside `.mason`, because Masonry positions them itself.



## 5. The pager (horizontal scrolling)

Sections sit side by side in a horizontal flex track (`.pager`). Pages turn **right to left** by a sideways gesture, and vertical scrolling only ever moves inside a section. This is deliberate: it is not vertical page scroll, and a vertical scroll never changes the page.

- **URL is the single source of truth.** `/`, `/projects`, `/hackathons`, `/blogs`, `/leadership` each map to a section. Any path change animates the track. Gestures, keys, dots and sidebar all just change the path (`navigate(path, { replace: true })` for gestures).
- **Animation:** custom `requestAnimationFrame` tween, 720ms, ease-in-out cubic, plus a 500ms hold (`COOLDOWN`) so a second swipe cannot chain into another section. Native `scroll-behavior: smooth` is not used because its duration cannot be controlled. Scroll snap is switched off during the tween and restored after.
- **Trackpad:** a sideways two-finger swipe turns the page once it has travelled `SIDE_PUSH` (70 px). A gesture is a run of wheel events with gaps under 160ms; its axis is decided once at the start (so a slightly diagonal swipe does not switch mid-way) and it moves one page at most, so momentum cannot skip sections.
- **Mouse:** press and drag sideways. The page follows the pointer, then settles on the nearest section: it turns if pulled past 14% of the width (`DRAG_SHARE`), or thrown (`DRAG_FLING`, 0.6 px/ms, after at least 60 px). A drag never counts as a click on the card underneath, and text is not selected while dragging.
- **Touch:** horizontal swipes pan the track natively and snap, URL synced when it settles. A vertical swipe of at least 90 px at the end of a section still moves on (phones).
- **Other inputs:** arrow left/right, arrow down/up, Page Down/Up and Space (the last three only when the section fits); the bottom dots; the sidebar.
- **Arriving** at a section always lands at its top.
- **Elastic ends:** there is no custom effect. On a desktop each section is part of the page, so the window scrolls it and the browser's own rubber-band applies at the top and bottom, exactly as on the admin page and the blog write-ups. (Chrome only bounces the page itself, never a scrolling box inside it, which is why the sections do not scroll inside their own box on a desktop.) The track takes the height of the section on show; the section leaving is pinned in place while the page returns to the top.
- **First load:** a deep link such as `/blogs` positions the track instantly with no slide.
- **Phones use the same pager.** Below 760 px the sidebar becomes a one-row top bar, the section fills the rest of the screen (`100dvh`), and the outbound links live in the Find me card.

## 5b. Scroll consistency (read before touching the pager)

- **Blog write-ups** (`/blogs/:slug`) are the one normal scrolling page; they arrive from the right with the same easing.
- Do not special-case a section to scroll differently. If a section feels long, it scrolls inside itself; only a sideways gesture, a drag, keys, dots or the sidebar change the page.

## 6. Color theory

### Principle
Real, pigment-like colors, not a tech gradient. The blue-black and indigo-to-violet look is the default of generated interfaces, so it is avoided on purpose: no violet or purple anywhere, no gradient washes, flat fills only. Accents are earth pigments (denim, moss, terracotta, ochre, oxblood, petrol) on neutrals that lean warm.

### Accent palette (CSS variables, light / dark)

| Token | Light | Dark | Reads as | Used for |
|---|---|---|---|---|
| `--c-blue` | `#3d5a80` | `#34506f` | Denim | Primary: Now banner, first tiles, hero details |
| `--c-emerald` | `#2f7a52` | `#3a6a49` | Moss / forest | Second tile color |
| `--c-vermilion` | `#a85444` | `#98483a` | Terracotta / brick | Warm counter-accent, the "podium" hackathon |
| `--c-ochre` | `#8f6618` | `#86641f` | Ochre / mustard | Fourth tile color |
| `--c-burgundy` | `#8a3a4c` | `#7a3243` | Oxblood | Rare accent |
| `--c-teal` | `#2b6f78` | `#2b6266` | Petrol | Cool counter-accent |

Rules: tile fills keep white text at about 4.5:1 or better. Dark variants are slightly lower in chroma so a saturated fill sits on a dark surface instead of glowing off it. No black overlay on dark tiles (it made them muddy); a 1px inner hairline defines the edge. Never reintroduce hues between 260 and 330 degrees.

### Neutrals
- Light: `--bg #fff`, `--panel #f7f7f6`, `--line #e6e5df`, `--ink #16150f`. Slightly warm, matching the reference.
- Dark: warm graphite, not blue-black: `--bg #141311`, `--panel #1b1a17`, `--raised #24221e`, `--line #302e29`, `--ink #ece9e1`. The warm bias keeps the earth accents harmonious (same temperature family) and avoids the cold-neon feel.
- The theme is set before first paint by an inline script in `index.html` (saved choice, else system preference).

### Chips and pills (reel, skills)
Defined in OKLCH so lightness is equal and only hue changes, which keeps a row of many chips harmonious instead of rainbow:

- Light: background `oklch(94% 0.035 h)`, text `oklch(40% 0.12 h)`, border `oklch(85% 0.06 h)`.
- Dark: background `oklch(31% 0.055 h)`, text `oklch(87% 0.07 h)`, border `oklch(43% 0.08 h)`.
- Hover fills solid at `oklch(50% 0.14 h)` (light) or `oklch(62% 0.13 h)` (dark).
- Hues come from `palette.ts`: earth pigments only (denim 245, moss 160, terracotta 40, ochre 85, petrol 195, brick 15, olive 130). Chroma is kept low (0.035 to 0.14) so nothing looks neon.

### Tints
Expandable white cards tint toward their accent on hover and when open: 8% in light, 12% in dark, with a border at 45% accent. Badges and skill chips use 14% to 24% accent tints.

## 7. Typography

**The type system lives in one block at the end of `src/styles.css` ("TYPE SYSTEM"), with tokens in its own `:root`.** It was rebuilt on 2026-12-15 because three earlier passes had stacked up: the site was using 28 font sizes, 10 weights and 17 letter-spacings, and some page titles (26px) were smaller than the tile titles under them (28px). Older type declarations higher in the file are now overridden by it. **Add or change type only in that block and only through its tokens**, never in a component's own rule.

### One job per family

| Role | Family | Used for |
|---|---|---|
| Page headlines (on the open canvas) | **Fraunces** 560, SOFT 100, WONK 1 | The hero line, page titles (`.page-head h1`), the admin title. Never inside a box |
| Titles inside a box | **Bricolage Grotesque** 700 (h4 650), wdth 94 (86 in narrow tiles) | Card titles, tile titles, the Now banner, timeline items, organiser names, write-up chapters and title, search result titles, the game's names and headings |
| Big numbers | **Bricolage Grotesque** 800, wdth 90 | Tile figures, admin counts, the write-up drop cap |
| Teaser | **Fraunces italic**, SOFT 100, WONK 1 | The one line under a title (tiles, cards, the Now banner, a write-up's subtitle, the Paper Hands aside, the photo caption) |
| Reading | **Fraunces roman**, SOFT 50, WONK 0 | Summaries, card bodies, timeline lines, page intros, the hero intro, write-up prose |
| Interface | **Inter** 400/500/600 | Navigation, buttons, link pills, form labels and small print |
| Facts | **JetBrains Mono** 400/500 | Dates, kickers, chips, stacks, captions, counters, keyboard keys |
| Voice | **Caveat** 600 | Only the hero greeting and the scribble beside the portrait. The Paper Hands aside used to be a third Caveat line; it is a teaser now |

The rule of thumb: **Fraunces upright on the canvas, Bricolage inside boxes.** A write-up's title is Bricolage because it sits inside its colored header tile.

### One scale

| Token | px | Role |
|---|---|---|
| `--fs-caps` | 11 | mono uppercase chips and counters, tracked +0.06em |
| `--fs-mono` | 12.5 | every other mono text |
| `--fs-fine` | 13 | Inter small print, secondary nav |
| `--fs-ui` | 14 | Inter interface text (500), labels (600) |
| `--fs-teaser` | 15 | teaser under an h3 |
| `--fs-teaser-lg` / `--fs-read` | 17 | teaser under an h2 / reading text |
| `--fs-read-long` | 18 | hero intro and write-up prose |
| `--fs-h4` | 17 | timeline items, organiser names, search results (650) |
| `--fs-h3` | 21 | every card title and narrow tile title |
| `--fs-h2` | 27 | wide tile titles, the Now banner, chapters, the game reveal |
| `--fs-h1` | 32 | page titles and the hero line (28 under 1250px, 26 under 760px) |
| `--fs-display` | 40 | a write-up's title (36, then 30) |
| `--fs-num` | 34 | big numbers (28 in narrow tiles) |

- **Hierarchy:** page title (32) > wide tile title (27) > card title (21) > item title (17). A teaser is sized to its title (15 under 21, 17 under 27). If a new element does not fit a token, it is probably a new role: add a token here first.
- **Letter-spacing:** h1 -0.02em, h2 -0.025em, h3 -0.02em, h4 -0.01em, big numbers -0.03em, uppercase chips +0.06em, everything else 0.
- **Line-height:** titles 1.12 (h4 1.25), teasers 1.4, reading 1.62 (write-ups 1.68).
- **Uppercase** only on mono chips, kickers in the game and the write-up chapter counters.
- **Reading comfort:** prose under about 68ch, `text-wrap: pretty`; titles use `text-wrap: balance`. Numbers in prose stay lining.
- **Chapters:** blog sections are numbered with a mono counter (`01`, `02`...) above a Bricolage heading, and the first paragraph has a Bricolage drop cap.
- **Checked after the rebuild:** every pager section still fits one screen at 1366x870 and 1280x950 (no panel overflow), and the hero, page titles, tiles, a write-up, search and Paper Hands were looked at in light, dark and at 375px.

### Copy voice
Direct and a little dry. Numbers stay exact, the jokes sit in the framing, never in the facts. Examples already in the site: "886+ sources, one deterministic score, zero vibes", "Your laptop does the coding. Your phone holds the leash." Keep claims true: do not invent results, and never turn a figure into a rounder one for the sake of a line.

## 8. Cards

### Tile (`ExpandBanner`)
Flat muted fill, 28px radius, padding 28 by 32. Anatomy: chips (uppercase, dark translucent fill), title, one-line teaser, circular plus toggle bottom-left, and an **art slot** on the right that bleeds off the right edge.

- Collapsed: title + teaser only. Everything else lives behind the toggle.
- Expanded: summary, a two-column panel (stack / results) and action buttons. The art fades away and the head's min-height collapses.
- Art slot contents come from `Shot`: a browser-window frame holding either a real screenshot (`shot` in data) or a designed placeholder: a stack list, a headline metric with bars (blogs), or a node flow (`diagram`).

### Expandable white card (`ExpandCard`)
Outlined, 28px radius. Header shows kicker, title and a badge; body is hidden until opened. Used for hackathons, honors and skills.

### Timeline (`Timeline`)
Dotted spine, accent-colored dots, one item open at a time. Used for experience and leadership.

### Expand animation
`Collapse` uses `grid-template-rows: 0fr` to `1fr` plus opacity (0.6s). Closed content is `inert`, so it is not focusable. This avoids measuring heights in JS.

### Screenshots
Captured through Claude in Chrome from the deployed sites, resized to 1100px wide JPEG at quality 84, stored in `public/shots/`. Use a placeholder when a site is offline, mid-animation, or shows wording that conflicts with the content rules.

## 9. Motion

| Thing | Spec |
|---|---|
| Easing | `--ease: cubic-bezier(0.22, 1, 0.36, 1)` for movement, `--ease-soft: cubic-bezier(0.4, 0, 0.2, 1)` for color |
| Section glide | 780ms ease-in-out cubic (JS) |
| Card expand | 0.6s |
| Theme change | 0.5s cross-fade on background, color, border |
| Hover | 0.35 to 0.5s; nav pills nudge right 3px with an accent dot; tiles lift 5px and scale 1.01; art shifts up-left 6 to 8px |
| Scroll reveal | Elements fade/settle in (translateY 16px, scale 0.985, 0.7s), staggered 80ms by reading order |
| Headline | Words blur-in one by one (opacity 0 to 1, blur 10px to 0, 55ms stagger) |
| Pointer glow | A radial highlight follows the cursor on cards and tiles |
| Route changes | View Transitions API (0.32s) only for the blog post links |

`prefers-reduced-motion` disables all transitions and animations, and forces revealed content visible.

## 9b. Semantic search

A spotlight-style overlay (sidebar button, `/` or Cmd/Ctrl+K) that searches the site's own content by meaning, entirely in the browser.

- **Model:** `Xenova/all-MiniLM-L6-v2`, 8-bit quantized (about 25 MB), loaded lazily through transformers.js the first time the overlay opens, then cached by the browser. The ONNX wasm runtime is self-hosted from the build output. The main bundle is unaffected because the library is a dynamic import.
- **Index:** `public/search-index.json` holds about 47 content chunks with precomputed 384-dim vectors, so only the visitor's query is embedded at runtime. **Re-run `npm run index` whenever `src/data.ts` changes**, or the search will return stale content.
- **Ranking:** cosine similarity plus a keyword layer weighted by rarity (a small IDF), plus a small prior for projects and hackathons over write-ups. Projects are split into a summary chunk and a facts/stack chunk, and results are de-duplicated per project or blog so one item appears once.
- **Aliases:** plain-language synonyms per project live in `ALIASES` in `build-index.mjs` ("mobile app", "low latency", ...). Add one there when a natural query misses.
- **Fallbacks:** keyword-only matching shows instantly while the model downloads, and stays if the model cannot load.
- **Transparency:** each hit shows its similarity score and the matched words, and the panel states that everything runs locally.
- **File name caveat:** `search.ts` and `Search.tsx` collide on case-insensitive filesystems, so the engine is `searchEngine.ts`.

## 9b2. Hackathons

Colored tiles like Projects and Blogs, packed by `Masonry` with the standard tile layout (four hackathons plus the Honors tile make the usual five).

- Each tile is `ExpandBanner` with a colored fill (podium in terracotta, then blue, teal, ochre), a solid white result chip, the organiser's one-liner, and a small **organiser badge** (`OrgBadge` in `Hackathons.tsx`): the organiser's logo, name and event. There are deliberately **no stat tags or summary strips** here; they were removed on request, so do not reintroduce numbers on these tiles.
- Organiser logos live in `public/logos/` and are used only to identify the event: Zoho Catalyst and Economic Times (from their site icons), Redrob AI, and LatentCode (its own `favicon.svg`). They are trademarks of their owners.
- A new hackathon needs `org`, `logo` and `line` in `src/data.ts` next to the existing fields. Colors cycle through four fills.
- **Type:** Bricolage Grotesque (`--font-poster`) is used only for the organiser name here. Do not spread it to other sections.

## 9c. Paper Hands: "Would you hold?"

An optional game reached from a collapsed card named **Paper Hands** (kicker "or play") under "Find me" on the Experience section. The card expands to a short overview and a "Play" button, which dispatches an `open-lab` window event; `App.tsx` listens and mounts the game as a full-screen overlay.

**Status: shipped 2026-12-15. It replaced the rule lab** (the backtest terminal, Arena, level map, stars and Sandbox described in the previous version of this file; they remain in git history up to commit `1ab33cf`). Section 9c2 is the spec, with "As built" notes at its end. The engine, data and tax bullets below stay true and are reused unchanged.

- **Data:** real daily NAVs of an index fund tracking the Nifty 50, 2013 to 2026, from AMFI via mfapi.in. It is pulled once by `npm run data` into `public/data/nifty50.json` (about 70 KB). No API, key or network call is made at runtime. Re-run the script to refresh it.
- **Engine (`src/quant.ts`):** pure functions, long-only all-in/all-out. A signal decided at one close is filled at the **next** close (no look-ahead), and a position is never opened on the last day. Costs: Rs 20 plus 0.13% per trade, modelled as an index ETF; cash earns nothing while out of the market. Metrics: final value after tax, CAGR, volatility, Sharpe (6.5% risk-free), max drawdown, round trips, charges, tax. The game only needs `run`, `metrics` and `signals(..., 'hold')`; the SMA/momentum rules and `windows` stay in the file because the tests cover them, but nothing in the UI uses them.
- **Tax follows the law on the sale date:** short-term 15% and long-term 10% above Rs 1 lakh per financial year until 22 Jul 2024, then 20% and 12.5% above Rs 1.25 lakh; long-term gains were exempt before 1 Apr 2018; holdings bought before 1 Feb 2018 are grandfathered to the 31 Jan 2018 value; cess 3% before Apr 2018 and 4% after; long-term means held MORE than 12 months. Surcharge and loss set-off are not modelled (losses give no relief, which is conservative). Using today's rates on 2019-2021 trades would be wrong and a knowledgeable visitor would notice.
- **Tests (`npm run test:quant`, `scripts/test-quant.mjs`):** hand-worked examples for each tax rule and the fee model, a second independent implementation (the oracle) compared against the engine over 400 random periods/rules/options to 1e-9, and invariants (costs only reduce value, the blotter replays to the final value, buy and sell alternate). Run it after any change to `quant.ts`; it must stay green.
- **Honesty:** the game says "past data, not advice" and lists every assumption after the reveal.

## 9c2. "Would you hold?" build spec

### Why

The rule lab asked visitors to tune a rule and watch. The fun is in making the call yourself while the market falls, and the name Paper Hands is slang for exactly that: selling in a panic. Measured on the data file, the Nifty rose in 62% of months since 2014 and no simple signal beat "always up", so the skill a fair game can test is **staying calm**, and holding reliably wins. Guess-the-direction games were rejected for that reason: round by round they are luck.

- **Audience:** finance-curious developers first; recruiters must still understand it in ten seconds.
- **Goal:** a visitor plays one round in about two minutes, makes real hold-or-sell calls on real data, and at the reveal sees, in their own trades, what panic selling costs.
- **Non-goals:** live data, other assets, leverage, short selling, partial positions, leaderboards on a server, accounts.
- **Anti-goals:** anything moving on its own (the player always moves time); invented events, headlines or numbers; alarm styling meant to provoke panic (the market can do that by itself); the "Anti-slop rules" below.

### Approaches considered

| | Approach | Verdict |
|---|---|---|
| 1 | **Would you hold?** Hidden real window, one month per click, hold / sell / buy back, reveal at the end | **Chosen.** Real skill (calm), reuses the engine and its tests, short and replayable |
| 2 | Beat the Model: guess next month up/down with a confidence slider against a small forecaster | Rejected: a month of the index is close to a 62/38 coin, so it plays as luck |
| 3 | Nearest Neighbour: guess which sentence an embedding model finds closest | Rejected for now: needs hand-written rounds; not about Paper Hands |
| 4 | Keep the rule lab as a second mode after the new game | Rejected by the owner: replace fully, one game and one idea |

### How a round plays

1. **Pick a hidden window.** A random start, on a month boundary, such that 12 months of history exist before it and 24 months (24 x 21 = 504 trading days) after it. About 125 windows exist. Avoid the last 5 windows played (`localStorage` key `ph-seen`, a list of start dates).
2. **Hide the year.** Show prices rebased so the window's first day is 100. No dates, no year, no axis labels that give them away; the x axis counts months ("month 0" to "month 24"). The 12 months before the start are drawn as context in a quieter stroke, left of a "you start here" line.
3. **Start invested.** ₹10,00,000 in the index fund at the close of day one, exactly as the Couch Potato (buy-and-hold) starts.
4. **The player moves time, one month per click.** Three buttons, each makes a decision and advances one month (21 trading days):
   - **Hold** (when invested) or **Stay out** (when in cash): keep the position, next month.
   - **Sell everything** (when invested) or **Buy back in** (when in cash): change position, next month.
   No undo. Nothing ever advances without a click. Keyboard: Space or H = hold / stay out, S = sell, B = buy back; ignored while focus is on a button so Space does not double-fire.
5. **Fills follow the engine.** A decision at the close of month k's last day is filled at the next day's close (say so in one small line under the buttons). The position is a boolean signal per day built from the decisions, run through `quant.run` with charges and tax on. The value shown during play is `equity[t]` from that run (before tax; label it so); a sale's tax bill appears as a line in a short trade log once the fill day has been drawn.
6. **While playing, show only:** the chart so far, the current value, the month counter (n of 24), the month's change in the index (▲ or ▼ and a percent, neutral colours), position (invested or in cash) and the trade log. **Not** the Couch Potato's value: the head-to-head is the reveal.
7. **The reveal after month 24:**
   - The real dates: "1 Oct 2019 to 30 Sep 2021".
   - Hand-checked events that fall inside the window, marked on the chart (see "Events" below). No others.
   - Final values after charges and tax, You against the Couch Potato, and "won by" or "lost by" ₹X.
   - Your trades marked on the chart (▲ buy, ▼ sell) over both lines.
   - Up to three notes computed from the data, one per sale, worst first, for example "You sold in month 6, 24% below the high. Six months later the index was 31% higher." The "later" figure may use data after the window when it exists; say "six months later" only if six months of data exist, else use the window's end. A buy-back note compares the price paid with the price sold at.
   - A small details block: charges, tax, months out of the market, the trade list, and the assumptions from 9c.
   - **Play again** (a new hidden window) and **Close**.
8. **Record:** rounds played and rounds won against the Couch Potato, in `localStorage` key `ph-record`. Shown quietly in the header ("3 rounds, 2 ahead of the Couch Potato"). No stars, levels or streak mechanics.
9. **First visit:** one sentence above the chart instead of a tour: "A real stretch of the Nifty 50, year hidden. You have ₹10 lakh invested. Each click moves a month. Will you hold?"

### Events (the only labels allowed)

A short constant list of dated, well-known Indian market events, each checked by the builder against a reliable source before shipping and against the data file (the index must actually move around that date). Starting candidates: the 8 Nov 2016 demonetisation announcement, the March 2020 COVID crash (low on 23 Mar 2020 in the data file), and the 4 Jun 2024 general election results day. Add one only with a source; if a date cannot be verified, leave it out. Never write headlines or invent causes.

### Look

The site's own system, as the Arena was: the neutrals and accent tokens in `styles.css`, Inter for text, JetBrains Mono for every number, Fraunces only for the two names at the reveal (You, Couch Potato). Gains `--c-emerald`, losses `--c-vermilion` (lightened in dark mode as `.term--arena` did), the context history and the Couch Potato line `--ink-soft`, your line `--ink`. Outlined cards with `--radius-sm`. The PowerShell and Windows Terminal skins, the command line and the tabs are removed with the rule lab. Below 1000px everything stacks: chart, value, buttons, log. Buttons are large enough for thumbs.

### Code

- **Keep:** `src/quant.ts` and `scripts/test-quant.mjs` unchanged; `src/lab/format.ts`; the useful parts of `src/lab/charts.tsx` (the price/equity chart can be adapted; keep pointer and accessibility patterns).
- **Remove:** `src/lab/Lab.tsx` (rewritten), `src/lab/Arena.tsx`, `src/lab/RuleEditor.tsx`, `src/ruleLang.ts`, `scripts/test-rulelang.mjs`, the rule-lab parts of `src/lab/engine.ts` and `scripts/test-lab.mjs`, the `test:rules` script, the `#rule=` opening in `App.tsx`, and the now-unused CSS (`.t-*`, `.term--ps/wt`, `.fam`, `.sbx`, `.code-*`, `.map-*`, `.intro-*`, `.wf-*`). Old `localStorage` keys (`lab-*`) are simply no longer read.
- **New pure helpers (in `src/lab/engine.ts`, tested by `npm run test:lab`):** list valid windows; pick one avoiding recent starts; build the daily signal from a list of monthly decisions (respecting next-close fills); compute the reveal notes; filter events to a window. Tests must show: the signal for "hold every month" reproduces the Couch Potato exactly; any decision list gives `run` results whose trades replay correctly; notes use only data that exists; no window is chosen without 12 months before and 24 after.
- **Copy elsewhere:** the Experience card (`src/pages/Experience.tsx`) gets the new premise ("Would you hold?") and its button reads "Play"; `scripts/build-index.mjs` gets a new Paper Hands description, then run `npm run index` and commit `public/search-index.json`.

### Anti-slop rules

- Use the site's tokens and type. No new palette, gradients, glassmorphism, glows, neon or purple.
- No emoji. The only glyphs are ▲ and ▼.
- No decorative motion. A new month may draw in over about 300ms; nothing else animates. Respect reduced motion (draw instantly).
- No invented numbers, events or headlines. Every figure comes from the engine or the data file.
- Copy is specific and plain. Never: "unlock", "supercharge", "seamless", "level up", "dive in", "journey", exclamation marks. Losing is stated calmly.
- Hierarchy through type and space, not boxes, badges or icons.
- No generated images. Charts drawn from real data are the visuals.

### As built (2026-12-15)

- **CSS prefix is `phg-`, not `ph-`.** The site already uses `.ph` for the placeholder art in tiles (around line 1600 of `styles.css`), and a global `.ph li` rule turned the trade log into white boxes. All game classes are `.phg-*`. The `localStorage` keys stay `ph-record` and `ph-seen`.
- **Round geometry:** a round's slice has 506 days. Index 0 is day one (both players buy at its close); decision k is made at the close of index `1 + 21k` and filled at the next close. "Hold every month" reproduces the Couch Potato exactly, and nothing shown at month m depends on a later decision; `npm run test:lab` checks both over 300 random games.
- **Your money during play** is the engine's equity on the current day, before tax, so it can already differ from ₹10,00,000 at month 0 (one trading day has passed since the buy).
- **Notes** pick the three costliest trades and then list them in date order, so a buy-back note never comes before the sale it refers to.
- **Events shipped:** 9 Nov 2016 (first trading day after the demonetisation announcement), 23 Mar 2020 (COVID-19 lockdown sell-off, the Nifty's worst day since at least 2000), 4 Jun 2024 (general election results day; Nifty closed down about 5.9%). Each was checked against news coverage (Business Standard, Al Jazeera) and against the data file, where the fund moved -1.3%, -12.9% and -5.9% on those days. No magnitudes are written in the labels.
- **Keyboard hints** are hidden on touch screens (`hover: none`). The main button keeps focus after every click, so Space plays a whole round; Tab cycles inside the overlay.
- **Record** appears in the header only after the first finished round. There are no stars, levels, tabs, skins or command line.

### Carry-over rules

Everything in sections 9 to 10 still applies: reduced motion, `inert` on hidden content, `data-*` for DOM-set state, Esc closes the overlay, focus stays inside it. Check it at about 870px and 950px viewport height and at 375px wide, in light and dark. After building run `npm run test:quant`, `npm run test:lab` and `npm run build`.

## 9d. Toggles, motion and card size

- Every expand toggle (cards, tiles, timeline rows) is the shared `WheelToggle`: on hover the circle rolls left half a turn and a label ("Expand" or "Collapse") opens where it was. The roll is a transform, so the card's layout never shifts, and the label never appears on touch devices.
- **One pace for expand and collapse:** `--expand-dur` (0.71s, which is 0.85s sped up 1.2x) with `--ease-expand` (a soft ease-in-out). Change the token, not individual rules.
- **Nothing may re-flow in a single frame.** Height changes animate through `Collapse` (`grid-template-rows` 0fr to 1fr), and grids use `align-items: start`, so a neighbour only moves as the height grows. An opened tile therefore grows downward inside its own column. It does NOT jump to a full-width row; that re-flowed every other tile in one frame and was removed.
- **Safety net for future layouts:** `useSmoothLayout` in `App.tsx` records the position of every `.card`, `.banner` and `.reel` in the current section when any `.expand-head`, `.banner-head` or `.tl-head` is clicked, then glides whatever moved discretely from its old spot to its new one with `--expand-dur`/`--ease-expand`. It works in content coordinates, so scrolling is ignored, skips resized elements (to avoid distorting content) and respects reduced motion. New sections that use the shared components and these class names get this for free; if you introduce a new kind of card, give it the class `card` or `banner`.
- **Do not shrink cards to fit a short window.** Tiles keep the reference's generous size. A section taller than the screen scrolls inside itself before handing over to the next section; that is the intended fallback, not a bug to fix by compacting.

## 9e. Deploying to Vercel

- `vercel.json` pins `framework: vite`, `buildCommand: npm run build`, `outputDirectory: dist`, a SPA rewrite that leaves real files alone, and long-cache headers for hashed assets.
- **`installCommand` sets `ONNXRUNTIME_NODE_INSTALL=skip`.** transformers.js depends on `onnxruntime-node`, whose postinstall downloads large CUDA binaries on Linux. The site only uses the browser build, so the download is pointless and can slow or fail an install. `.npmrc` repeats the setting for local installs.
- `engines.node` is `>=20.19`; Vercel's default Node satisfies it. Use `npm ci` (lockfile is committed).
- The build output is about 28 MB because the onnxruntime WebAssembly runtime (about 27 MB) is shipped as a static file and loaded only on the first search. That is well within limits; do not "fix" it by loading from a CDN, since the pinned onnxruntime version is a dev build that may not exist there.
- Imports are case-sensitive on Linux. Keep file names and import paths identical in case (a check of all relative imports passed).
- Scripts under `scripts/` run only on a developer machine (`npm run index`, `npm run data`, `npm run test:quant`) and are not part of the Vercel build. Re-run `npm run index` after editing `src/data.ts` and commit the regenerated `public/search-index.json`.

## 10. Hard-won rules (do not repeat these bugs)

1. **Never add state to `class` from outside React.** The reveal observer originally added `is-in` by hand; React rewrote `class` on re-render and cards snapped invisible after toggling. Reveal state is the data attribute `data-in`. Anything DOM-added by an effect must use `data-*`.
2. **Lazy-loading images inside the off-screen pager can leave them blank.** Screenshots load eagerly and fade in on `load`, over a neutral skeleton so there is no white flash.
3. **First paint must not animate for deep links.** The pager positions the track instantly on mount.
4. **`inert` on collapsed content** keeps keyboard focus out of hidden cards.
5. **Do not rely on `100vh` fitting by luck.** Any added content should be re-checked at about 870px and about 950px viewport height.
6. **The PDF must be served as a file**, not rewritten to `index.html` (see `vercel.json`).

## 11. How to change things

- **Add a project:** add an object to `projects` in `src/data.ts` (slug, title, tagline, summary, tags, color variable, stack, facts, links). Every project card must link its GitHub repo (label `GitHub`), plus a live site when one exists. Hackathon entries carry a `repo` field too. Blog entries do not link repos; they link the live write-up or demo only. Add `shot` (path in `public/shots/`) or `diagram` or neither (stack placeholder). Recheck the section still fits one screen.
- **Add a blog:** add to `blogs` in `src/data.ts` with a `metric` for the placeholder. The write-up page is generated from `sections`.
- **Add a section:** add a page component, then an entry in the `sections` array in `src/App.tsx`. The pager, sidebar, dots and URLs follow automatically. Give it its own accent in `palette.ts` order if needed.
- **Change colors:** edit the `--c-*` tokens in both the light and dark blocks of `styles.css`. Keep white text contrast and keep dark variants less chromatic than light.
- **Change timing:** `DURATION` and `COOLDOWN` at the top of `src/Pager.tsx`.
- **Replace the photo:** crop 4:5 around the face, resize to 480x600, save to `public/varun.jpg`.
- **Replace the resume:** overwrite `public/varun_resume_aiqa.pdf`.

## 12. Verifying a change

1. `npm run build` must pass (it runs `tsc`). After touching Paper Hands, also `npm run test:quant` and `npm run test:lab`.
2. Serve the build on the LAN with `npx vite preview --host 0.0.0.0` and open it in Chrome on the other machine; check every section in light and dark, expand one card per section, and scroll through all five sections with the wheel.
3. Check overflow per panel in the console: `panel.scrollHeight - panel.clientHeight` should be 0 (under 40 is tolerated).
4. Check no console errors and that `/varun_resume_aiqa.pdf` returns a real PDF.

## 13. Repository rules

- Commits are authored only by the owner (`varuntripathi-029`). No co-author trailers and no AI tool names in commit messages.
- Keep secrets out: `.env*`, key files and `.claude/` are git-ignored. The root copy of the resume is ignored; only `public/` is served.

## 12. Visitor counts, the note list and /admin

- **Server:** one Vercel function, `api/pulse.ts`, backed by Upstash Redis (REST). Variables: `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `ADMIN_PASSPHRASE`, optional `STATS_PREFIX` (keeps test data apart). Real values live only in Vercel and in the git-ignored `.env.local`; `.env.example` lists the names.
- **Counting** (`src/pulse.ts`, called from `App.tsx`): each section or write-up landed on is one view. A random id in localStorage makes one person one unique visitor (HyperLogLog), no cookies, no IP stored. Local hosts, Do Not Track and the owner's own browser (set after signing in to /admin) are skipped.
- **Emails** are opt-in only: the form under Find me (`Subscribe.tsx`) says what the address is used for, has a hidden honeypot field and a per-client hourly limit.
- **/admin** (`pages/Admin.tsx`): not linked anywhere, `noindex` by meta and `X-Robots-Tag`. The passphrase is checked on the server with a constant-time compare, with a lockout of 10 wrong tries per hour per client. Shows visitors, visits, section views, 30-day bars, sections, referrers, countries, and the email list with copy-all and CSV.
- **Local:** `npm run dev` serves `/api/pulse` through a small Vite plugin using `.env.local`. Use `STATS_PREFIX=test` there and delete `test:*` keys afterwards.
- **Quarterly reset:** counts are stored per calendar month (`pf:YYYY-MM:...`) and every key is set to expire at 00:00 IST on 1 Jan, 1 Apr, 1 Jul and 1 Oct (`EXPIREAT`), so each quarter starts from zero with no cron job and the free database stays small. `/admin` shows the whole quarter or any one of its three months (unique visitors across months use `PFCOUNT` over several keys, so they are not double counted). Emails are the one thing that is never reset.
- Never add the admin path to the sidebar, search index or sitemap, and never print the passphrase or tokens in logs or chat.

## 13. The hero card

- The portrait sits **beside** the words (photo 120x150, which is the size to keep, with the handwritten "yes, a real person" under it) in the top-left corner of the card, on the same padding as the text, with the words aligned to its top. The card has generous padding (44px by 48px) and a 31px headline so it does not feel cramped. Below 560px it stacks.
- The Experience page is two independent columns (`.exp-col`): hero then the Experience timeline on the left, "Now", Find me, Paper Hands, the toolbox and the reel on the right. Opening a card only moves its own column, and the timeline rises right under the hero. Below 1000px the columns dissolve (`display: contents`) and `order` restores hero, Now/Find me, Experience, toolbox.
- Pressing the portrait (it is a button) opens it large in a dialog (`Portrait.tsx`, `data-overlay="photo"`, so the pager ignores arrow keys while it is open). Click outside, the close button or Esc dismisses it and focus returns to the portrait. The source image is 480x600, so replace `public/varun.jpg` with a larger crop if it should be sharper when enlarged.
