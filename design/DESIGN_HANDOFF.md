# lootcade · 2B Neon Spotlight · Design handoff

Target: Next.js 16 + React 19 + Tailwind 4 (`/app`). Ground truth is the `<style>` block in
`design/pages/home.html` and `design/pages/machine.html`. Rules come from `design/pages/ART.md`. Visual reference:
`design/shots/*.png`. All values below were taken from that CSS. "Derived" marks anything the static mockups do
not show, such as hover, loading and mobile behaviour.

> Conflict note: ART.md says the CTA fill is `#E8217F`, but the CSS uses `--pinkf: #D81B78`. **Use the CSS value.**
> ART.md also lists a hairline `#2A2238`. The CSS actually uses `#211A2E` for row dividers and `#221B30` for the footer rule.

---

## 1. Direction

1. Every machine stands alone on a dark stage, like a toy launch: hot-pink key light on the left, cyan rim light on the right.
2. The page is calm and dark with lots of air. Colour comes only from the renders, the one pink button and the live dots.
3. Friendly and candy-like, never luxury: rounded geometry (24/28/32 radii, pill controls) and a quirky grotesk.
4. Short, playful copy: "Pop a capsule. Keep the loot.", "Turn the crank", "Ooh, a Rare!".
5. One delightful moment per page: the win toast on home, the popped-capsule "Your last pull" card on the machine page.

### Simplicity rules (hard)
| Rule | Meaning |
|---|---|
| One pink CTA per view | `btn-p` appears once per viewport. Everything else is `btn-q`, `lnk` or a pill. |
| Glow is rationed | Glow is allowed on renders (baked in), the pink CTA, cyan live dots / crank hotspot, and the jackpot number (`.jack`). Nothing else glows. |
| Tone-shift surfaces, not borders | Panels are `#15101F` on `#0C0914`, radius 24–32. Cards have no outlines. 1px dividers are used only between rows of a list. |
| Pills for controls | Nav, filters, segments, qty and camera switches all use `border-radius: 999px` with 44px+ height. |
| Clutter audit | After each build pass, delete anything that does not help someone pick or play a machine. Do not add stats bars, tickers, bulb borders, a second CTA, Share/Watch or a breadcrumb. |
| Colour semantics | Cyan means **live** only. Amber means **legendary/jackpot** only. Pink means **the CTA and the brand** only. Avatars are violet, never pink, so the logo stays the only pink ball. |

---

## 2. Tokens

### Colour
| Token | Hex | Use |
|---|---|---|
| `bg` | `#0C0914` | page |
| `s1` | `#15101F` | tone-shift surface (play card, band, box map, prize cards, filter chips, seg track) |
| `s2` | `#1D1729` | raised: pills, nav `.on`, `btn-q`, qty pills, step circles, avatars, toast/pop bg (`rgba(29,23,41,.94)`) |
| `s3` | `#282139` | pill-in-pill selected (seg `.on`, cams `.on`, wallet `.addr`) |
| `shot` | `#140D20` | card image tile background |
| `stage` | `#0A0712` | machine-page stage background |
| `line` | `#211A2E` | row dividers (tiers, calc, proof, feed) |
| `line-ftr` | `#221B30` | footer top border |
| `track` | `#2B2340` | stock bar track |
| `line-strong` | `#3A3050` | calc total rule, "popped" dot ring in the box map |
| `tx` | `#F8F4FF` | primary text |
| `tx2` | `#C7BEDD` | secondary text, nav links, footer mono logo |
| `tx3` | `#A89EC4` | tertiary (`/ pull`, counts in chips, "ago") |
| `on-light` | `#140F1E` | text on selected light pills (`chip.on`, `qty .on`) |
| `pink` | `#FF3D9A` | CTA glow colour, `hot` badge dot |
| `pink-fill` | `#D81B78` | **CTA fill** (white label) |
| `pink-text` | `#FF6CB4` | pink text on dark (hero 2nd line, eyebrow) |
| `cyan` | `#2BE4FF` | live dot, crank hotspot, escrow shield icon |
| `amber` | `#FFB547` | jackpot, "Almost gone" badge |
| Tier 3 legendary | `#FFB547` | `.t-l` (same as amber) |
| Tier 2 epic | `#FF6EC7` | `.t-e` |
| Tier 1 rare | `#3FE0FF` | `.t-r` |
| Tier 0 common | `#D3CBEA` | `.t-c` |
| Brand Capsule Pink | `#FF3B8D` | logo ball base, `--capsule` |
| Brand Shell Cream | `#FFF1DE` | logo lid and letters, `--cream` |
| Brand Night Ink | `#16101F` | logo on light, app-icon tile |
| Brand Pink-on-light | `#E31C6E` | logo ball on light backgrounds |
| Capsule inside | `#7E1747` | popped capsule bowl interior |
| Badge "new" dot | `#A6E36B` | |
| Avatar / identicon | `radial-gradient(circle at 30% 30%, #E4DAFF, #8E6BFF 45%, #3A2A80)` | violet, never pink |

Machine light colours (`--c`, used for the stock bar fill and the faint pool under the image):
| m1 | m2 | m3 | m4 | m5 | m6 | m7 | m8 |
|---|---|---|---|---|---|---|---|
| `#FF4A63` | `#8E6BFF` | `#A6E36B` | `#FF8A2A` | `#FF8FD6` | `#4C83FF` | `#4FF2C6` | `#FFC94A` |

The real model has no `m1..m8`. Store an `accent` per machine, or derive it as `hash(machineId) % 8`, and set it inline
with `style={{'--c': accent}}`.

### Type
Two families only. No mono, no LED/pixel fonts. Everything numeric uses `font-variant-numeric: tabular-nums`, set on the root.
Display (`.d`) is Bricolage Grotesque. UI is Plus Jakarta Sans.

| Role | Family | Size | Weight | Line-height | Tracking |
|---|---|---|---|---|---|
| Hero h1 | Bricolage | 92 | 800 | .95 | -.024em |
| Machine h1 | Bricolage | 68 | 800 | 1 | -.026em |
| Band h2 | Bricolage | 60 | 800 | 1 | -.028em |
| Section h2 (`.sec-h`) | Bricolage | 48 | 800 | 1.05 | -.024em |
| Explore h2 | Bricolage | 44 | 800 | 1.05 | -.02em |
| EV big number | Bricolage | 80 | 800 | 1 | -.03em |
| Play price | Bricolage | 44 | 800 | 1 | -.02em |
| Hero stats number | Bricolage | 30 | 700 | 1.1 | -.02em |
| Card name | Bricolage | 27 (ART.md: 24) | 700 | 1.15 | -.015em |
| Pop title "Ooh, a Rare!" | Bricolage | 26 | 800 | 1.1 | -.02em |
| Prize card h3 | Bricolage | 22 | 700 | — | -.02em |
| Lede | Jakarta | 20 (band 19) | 400 | 1.5 | 0 |
| Section sub | Jakarta | 18 | 400 | 1.5 | 0 |
| CTA label | Jakarta | 18 (machine 19) | 800 | — | -.005em |
| Price on card, qty pill | Jakarta | 18 | 800 | — | 0 |
| Body | Jakarta | 16 | 400 | 1.5 | 0 |
| Nav, chips, buttons-q, meta | Jakarta | 15 | 600 (btn-q 700) | — | 0 |
| Small / labels | Jakarta | 14 | 600 | 1.4 | 0 |
| Min label | Jakarta | 13 | 600–700 | 1.2–1.35 | 0 |

Fonts, with weights exactly as in the mockup link:
`Bricolage Grotesque: opsz,wght@12..96,500..800` · `Plus Jakarta Sans: wght@400..800`.

```ts
// app/src/app/layout.tsx
import { Bricolage_Grotesque, Plus_Jakarta_Sans } from "next/font/google";
const display = Bricolage_Grotesque({ subsets: ["latin"], axes: ["opsz"], variable: "--font-display", display: "swap" });
const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
// <html className={`${display.variable} ${sans.variable}`}>
```

### Radii
| Token | px | Use |
|---|---|---|
| `pill` | 999 | every control, badges, chips |
| `xs` | 12 | logo focus ring |
| `sm` | 14 | tier icon tile (40px) |
| `md` | 18–20 | toast art (18), prize art (20) |
| `card` | 24 | card image tile, pop card |
| `toast` | 22 | toast |
| `panel` | 28 | play card, prize card |
| `stage` | 32 | stage, box map, create band |

### Shadows and glows (exact)
```css
--shadow-cta: inset 0 1px 0 rgba(255,255,255,.28), 0 0 0 1px rgba(255,61,154,.55), 0 10px 36px rgba(255,61,154,.42), 0 0 72px rgba(255,61,154,.22);
--shadow-float: 0 18px 44px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.06);   /* toast, pop card */
--shadow-rail: 0 12px 30px rgba(0,0,0,.35);                                       /* colour picker rail */
--glow-live: 0 0 0 4px rgba(43,228,255,.16), 0 0 12px rgba(43,228,255,.8);       /* 8px live dot */
--glow-live-badge: 0 0 10px rgba(43,228,255,.9);
--glow-hotspot: 0 0 0 6px rgba(43,228,255,.18), 0 0 18px rgba(43,228,255,.7);     /* + 2px cyan border */
--glow-jackpot-text: 0 0 18px rgba(255,181,71,.55);                               /* text-shadow on .jack */
--glow-jackpot-dot: 0 0 0 3px rgba(255,181,71,.25), 0 0 16px rgba(255,181,71,.9); /* legendary dot in box map */
--swatch-on: 0 0 0 3px var(--s2), 0 0 0 5px var(--tx);
```
Overlays: chips on images use `rgba(12,9,20,.78)` and badges use `rgba(12,9,20,.8)`. Sold-out tiles get
`rgba(12,9,20,.56)` plus `grayscale(1) brightness(.75)` on the image.
Hero art fade: `linear-gradient(90deg, bg 0, rgba(12,9,20,.8) 50px, transparent 180px)` plus 110px bottom and 90px top fades to `bg`.

### Spacing / layout
- 8px rhythm. Artboard 1440, container **1280** (`max-width:1440px; padding:0 80px`). Header row 88px.
- Section gap 120px (`.sec`, `.create`, footer `margin-top`). Explore starts 56px under the hero.
- Home grid: 3 columns, `gap: 64px 32px`, tile height 540 (3:4 at ~405 wide).
- Machine top: `grid-template-columns: 784px 1fr; gap: 32px`. Stage 776 tall. Odds: `640px 1fr; gap 72`. Fair: `1fr 1fr; gap 64`. Prizes: 5 columns, gap 24.
- Play card padding 24. Qty grid 3 columns, gap 8. Pull button height 64.

### Tailwind 4 `@theme` (paste into `globals.css`, replacing the Geist block)
```css
@import "tailwindcss";

@theme {
  --font-display: var(--font-display), "Bricolage Grotesque", system-ui, sans-serif;
  --font-sans: var(--font-sans), "Plus Jakarta Sans", system-ui, sans-serif;

  --color-bg: #0C0914;
  --color-s1: #15101F;
  --color-s2: #1D1729;
  --color-s3: #282139;
  --color-shot: #140D20;
  --color-stage: #0A0712;
  --color-line: #211A2E;
  --color-line-ftr: #221B30;
  --color-track: #2B2340;
  --color-line-strong: #3A3050;
  --color-tx: #F8F4FF;
  --color-tx2: #C7BEDD;
  --color-tx3: #A89EC4;
  --color-on-light: #140F1E;
  --color-pink: #FF3D9A;
  --color-pink-fill: #D81B78;
  --color-pink-text: #FF6CB4;
  --color-cyan: #2BE4FF;
  --color-amber: #FFB547;
  --color-tier-0: #D3CBEA; /* common */
  --color-tier-1: #3FE0FF; /* rare */
  --color-tier-2: #FF6EC7; /* epic */
  --color-tier-3: #FFB547; /* legendary */
  --color-capsule: #FF3B8D;
  --color-cream: #FFF1DE;
  --color-night-ink: #16101F;
  --color-pink-on-light: #E31C6E;
  --color-capsule-in: #7E1747;
  --color-m1: #FF4A63; --color-m2: #8E6BFF; --color-m3: #A6E36B; --color-m4: #FF8A2A;
  --color-m5: #FF8FD6; --color-m6: #4C83FF; --color-m7: #4FF2C6; --color-m8: #FFC94A;

  --radius-sm: 14px;
  --radius-md: 20px;
  --radius-card: 24px;
  --radius-panel: 28px;
  --radius-stage: 32px;

  --shadow-cta: inset 0 1px 0 rgba(255,255,255,.28), 0 0 0 1px rgba(255,61,154,.55), 0 10px 36px rgba(255,61,154,.42), 0 0 72px rgba(255,61,154,.22);
  --shadow-float: 0 18px 44px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.06);
  --shadow-live: 0 0 0 4px rgba(43,228,255,.16), 0 0 12px rgba(43,228,255,.8);
  --shadow-jackpot: 0 0 0 3px rgba(255,181,71,.25), 0 0 16px rgba(255,181,71,.9);

  --tracking-display: -0.02em;
  --tracking-hero: -0.024em;
  --container-page: 1280px;

  --ease-out-soft: cubic-bezier(.2,.8,.2,1);
  --ease-pop: cubic-bezier(.34,1.56,.64,1);
}

:root { color-scheme: dark; }
body {
  background: var(--color-bg); color: var(--color-tx);
  font-family: var(--font-sans); font-size: 16px; line-height: 1.5;
  font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased;
}
.text-jackpot { color: var(--color-amber); text-shadow: 0 0 18px rgba(255,181,71,.55); }
```
Note: the `next/font` variables are named `--font-display` and `--font-sans`, the same names as the theme keys. If that
causes a self-reference, rename the next/font variables to `--nf-display` and `--nf-sans` and point the theme at those.
Tier lookup: `const TIER = ['tier-0','tier-1','tier-2','tier-3']` → `text-tier-${n}` (write out the four class names literally so Tailwind sees them).

---

## 3. Components

States marked (d) are derived. The mockups are static.

### Header `.hdr`
- Row: 88px tall, flex, gap 48. Order: logo, nav (`flex:1`), wallet.
- **Logo** `.logo > svg.lockup`: inline SVG with viewBox `-192 -45 973.39 148`, rendered at **197.3×30**, `top:-2px`. Ball 30px.
  Use the paths from home.html as they are (classes `lk-b` = capsule, `lk-l` = cream). Link `aria-label="lootcade"`, 44px tall,
  focus ring `outline-offset: 6px`, radius 12. Add `@media (forced-colors:active){fill:LinkText}`.
- **Nav** `.nav a`: pill, h44, px18, 15/600, `tx2`. `.on` = `bg s2` + `tx`. Hover (d): `tx` + `bg s2/60%`. Gap 4.
- **Disconnected** `.btn-q`: "Connect wallet" with wallet icon, h48, px22, `s2`, 15/700.
- **Connected** `.wallet`: pill h48 `s2`, padding `0 6px 0 20px`. Balance `124.50` 15/700 + `<small>` symbol 13/600 `tx2`,
  then `.addr` pill h36 `s3` with a 26px violet `.ava` and `7xKX…3fQa` at 14px. Click opens a menu (d): balance, Collect, Disconnect.
- Restyle `.wallet-adapter-button-trigger` in globals.css to `btn-q` (it is currently violet `#7c3aed` / radius 6).

### Footer `.ftr`
`border-top 1px #221B30`, row h104, gap 40. Mono lockup 157.9×24 (`top:-1px`) with every fill `tx2` (`#C7BEDD`). It uses the
**small-cut ball** (favicon.svg geometry placed with `translate(-192 -45) scale(1.48)`) plus the wordmark. Links 15/600 `tx2`,
gap 28. Right side: `Devnet · randomness by MagicBlock VRF · loot escrowed on Solana · © 2026 lootcade.fun` at 14px `tx3`.

### Buttons
| Class | Spec | States |
|---|---|---|
| `.btn-p` primary | h60 (hero) / h64 full-width (play card), px30, pill, `pink-fill`, white 18–19/800, gap 12, 22px arrow icon, `shadow-cta` | hover (d): `translateY(-1px)` + glow alpha up ~15%. active: `translateY(0) scale(.98)`. focus-visible: 2px `tx` outline, offset 3. disabled: `s2` bg, `tx3` text, no shadow. loading: label → "Pulling…" + spinner, keep width, `aria-busy` |
| `.btn-q` secondary | h48, px22, pill, `s2`, `tx` 15/700, gap 10 | hover (d): `s3`. disabled: `tx3` |
| `.lnk` quiet | inline-flex h48 16/700 `tx`, trailing 18px chevron in `tx2` (16px in lists) | hover (d): chevron `translateX(2px)`, text underline offset 3 |

Icons are a 24-unit stroke set: `fill:none; stroke:currentColor; stroke-width:1.9; round caps/joins`, 20px default (`.ic`).
Lucide at stroke 1.9 matches.

### Chips / badges
- **Filter chip** `.chip`: h44 px18 pill `s1`, 15/600 `tx2`, count `<span>` in `tx3`. `.on` = `bg tx` + `text #140F1E` (count `#5A5170`).
- **Seg** `.seg` (sort): track `s1` with padding 4. Items h44 px18. `.on` = `s3` + `tx`. Used for sort and camera switches (`.cams` sits on `rgba(12,9,20,.78)` over the image).
- **Badge** `.badge` (on the image tile, top-left 16/16, at most one): h34, padding `0 14 0 12`, `rgba(12,9,20,.8)`, 14/700, with an 8px dot.
  Dot colour: `hot` → pink · `new` → `#A6E36B` · `amber` ("Almost gone", "Last 9 · EV 4.8×") → amber · `livex` ("4 playing") → cyan + glow · sold out → white.
- **Live dot** `.live`: 8px cyan circle + `shadow-live`.
- **Image chip** `.chip` (stage): h44 px16 `rgba(12,9,20,.78)`, 14/600 `tx2`, bold part in `tx`.

### Filter row `.filters`
`[All 312] [Gacha 174] [Claw 138]` · 20px spacer · `[Tokens] [NFTs]` · `.seg` sort pushed right (`margin-left:auto`): Trending / New / Almost gone / Best EV. Gap 12, 28px below the heading.

### Machine card `a.card` (no box)
- `.shot`: radius 24, `bg #140D20`, aspect **3:4** (fixed 540 in the mockup, so use `aspect-[3/4]`), `object-fit:cover`, optional `.badge`.
- `.c-row` (mt20, baseline, space-between): name `h3` Bricolage 27/700 ellipsis · `.price` 18/800 + `<small>/ pull</small>` (`/ play` for claw) 14/600 `tx3`.
- `.facts` (mt4, 15 `tx2`, single-line ellipsis): `Gacha · top prize <b>50 USDC</b> · @mochi.sol`.
- `.meter` (mt16, gap16): `.bar` 4px, radius 4, track `#2B2340`, fill `var(--c)` at width = remaining/total · `.left` 14/600 `tx2` `<b>142</b> / 200 left`.
- **Hover (d):** tile `translateY(-4px)` over 200ms, image `scale(1.03)`, name `tx` stays. No outline or glow added.
- **Focus:** 2px `tx` outline on the tile, offset 4.
- **Sold out / ended** `.card.out`: grayscale image + 56% overlay, centred "All popped" (Bricolage 30/700) + "200 capsules in 6 days" (15 `tx2`), badge "Sold out", bar 0%.
- **Loading (d):** tile `s1` with a subtle shimmer, 2 text lines `s2` radius 8.

### Play panel (machine page right column)
Order: `.meta` (15/600 `tx2`: "Gacha by **@mochi.sol** · opened 3 days ago · 58 pulls") → `h1` 68 → `.stock` (6px bar in `--c` + "**142** / 200 capsules left") →
`.play` card (`s1`, radius 28, p24):
1. `.p-row`: `.p-price` Bricolage 44/800 `1 USDC` + "per pull" 16/600 `tx2` · right `.ev`: `EV 0.91 USDC` 20/800 over `RTP 91% per pull` 14 `tx2`.
2. `.qty` (mt22): 3 pills h52 `s2` 18/800 `×1 ×5 ×10`. `.on` = `bg tx` + `#140F1E`. This is a radio group (`role="radiogroup"`, arrow keys). Do **not** add price sub-labels.
3. `.btn-p` full width h64 (mt16): `Pull ×N · {N×price} {SYM}` →.
4. `.p-hint` (mt14, 14 `tx2`, centred): 18px cyan shield-check icon + "Loot escrowed · result in ~1 s via MagicBlock VRF".

Then `.tiers` (mt28), see below. Everything up to the tiers must fit in the first 900px on desktop. Section 4 covers the credit/Collect flow.

### Odds / tiers table `.tiers`
- Head (14/600 `tx2`): "What's inside" · "left · odds now".
- `.t-row`: grid `44px 1fr 76px 72px`, gap 14, h56, divider `#211A2E`.
  - `.t-ico` 40px radius 14 `s1`: a token coin (30px circle, 2px `currentColor` ring, 8px/800 symbol, coloured by tier) or the NFT image at 34px.
  - `.t-name`: tier label `<small>` 13/700 in tier colour + prize `<b>` 16/700 (`.jack` amber glow on legendary only).
  - `.t-left` 16/700 `1 <small>/ 1</small>` (`tx3`) · `.t-odds` 16/700 `tx2` with 2 decimals, `0.70%`.
- Order: legendary → common (3→0). Depleted tier (d): row at 45% opacity, odds `0%`, left `0 / 5`.

### Box map `.boxmap` (box mode only)
`s1` card, radius 32, p40. Grid of 20 columns, 20px dots, gap 8 (one dot per capsule, `total` dots). Popped dots are
`inset 0 0 0 2px #3A3050`. Remaining dots are filled with their tier colour, and legendary gets `shadow-jackpot`. Popped dots come first, then
the remaining ones in a stable shuffled order (seed by machine id). Legend 15 `tx2`: 12px dots + **count** + label + "popped".
Above ~400 capsules, switch to a stacked bar of the same colours (d). EV block next to it: `0.91` Bricolage 80 + `USDC` 28/800,
sub "back for every 1 USDC pull, on average · **RTP 91%**", `.calc` rows (grid `120px 1fr 130px`, h52): tier · `value × left / remaining` · contribution,
with a total row on a `2px #3A3050` rule. `.note` 15 `tx2`.

### Fairness 4-step receipt `.proof`
`ol` rows: grid `40px 1fr auto`, h80. `.step` 40px circle `s2` 15/800. Copy is `.who` (b 16/700, span 14 `tx2`) plus an optional `.lnk` with an ↗ icon.
1. "You paid {amount}" · `From 7xKX…3fQa · tx 4xQm…9fK2` → Explorer
2. "MagicBlock VRF rolled a number" · "Back on-chain in ~1 s, anyone can check it" → Verify
3. "It picked 1 of the {remainingBefore} capsules left" · tier-coloured "Rare · Rain Duck", "now in your wallet"
4. "The other {remainingAfter} stay locked" · `Vault 9hF3…kQ2p · the creator can't take them back` → Vault

Addresses are truncated `4…4` in `.mono` (Jakarta 700, `letter-spacing:.01em`, **not** a mono font). Empty state (d): "Pull once to see your receipt."

### Recent pulls feed `.feed`
Header `.feed-h`: live dot + "Live · 4 people pulling now". Rows: grid `40px 1fr auto 72px`, h64. 40px avatar (letter on `s2`;
"You" gets the violet gradient) · `.who` name + tier word in tier colour · `.won` prize 16/700 · `.ago` 14 `tx3`. Show 5 rows. New rows slide in at the top (see §6).

### Win toast `.toast` (home, and any global win notice)
Width 244, padding `12 18 12 12`, radius 22, `rgba(29,23,41,.94)` + `shadow-float`. Art is 60px radius 18 with a radial tier-tinted bg
`radial-gradient(circle at 50% 60%, rgba(tier,.34), rgba(tier,.06) 70%)` + the prize image inset 4. Text: `@kenji got a <em class=tier>Rare!</em>` 15/700,
sub `Rain Duck · 3m ago` 13 `tx2`. It bobs (`translateY(-6px)`, 4s ease-in-out loop). For system toasts (errors, tx sent), reuse the same
shell without art, at 14px. Errors use `#FF6E7F` (d) text on the same surface. Never use pink for errors.

### "Your last pull" popped-capsule card `.pop` (on the stage, left 24 / top 252)
Width 216, padding `16 18 18`, radius 24, same surface and shadow as the toast. `.pop-art` is 184×132 and built from two SVG layers with the prize between them:
- `cap-back`: shadow ellipse (`#000` at .35) · the **lid** (symbol.svg cream half with glint) at `translate(132 44) rotate(2) scale(.8261)`, lifted up and to the right ·
  the bowl interior ellipse `#7E1747` (cx92 cy86.3 rx34.2 ry7.6) · 3 seam-flash strokes (`stroke-width:3`, round caps) in **the pull's tier colour**.
- the prize image (`.duck`, 92px at 46/17) with a hop animation.
- `cap-front`: the **base** (symbol.svg pink half) at `translate(92 84) rotate(-28) scale(.8261)`, so the bowed seam becomes the bowl rim.
Copy: `.pop-k` "Your last pull · 20s ago" 13/600 `tx2` · `.pop-t` Bricolage 26/800 "Ooh, a Rare!" (per tier: "Nice, a Common", "Ooh, a Rare!", "Whoa, an Epic!", "JACKPOT!" (d)) ·
`.pop-n` "Rain Duck · ≈ 1.5 USDC" (value in tier colour) · `.pop-l` underlined links "Verify", "Swap to USDC". Copy the SVG paths from machine.html.
Amber is used for a legendary pull only. Hide the card if the user has no pull on this machine.

### Stage `.stage` (machine page left)
Radius 32, `#0A0712`, 776 tall. Chip `Live 3D · drag to rotate` (top-left 24/28), `.cams` Front/Side/Top (top-right 24).
**Crank hotspot** `.hot`: 24px circle with a 2px cyan border + glow and a `ping` 2s loop, a 142px cyan gradient line, and a tag "Turn the crank" 17/800 +
"Drag the handle a full turn, or just hit Pull." 14 `tx2`. Until the 3D viewer exists, the render image (`object-cover`) stands in.

### Create band `.band` (home)
`s1`, radius 32, h480. Copy block 72/72: eyebrow 15/700 `pink-text`, h2 60, p 19 `tx2`, CTAs (`btn-p` "Create a machine" + `lnk`).
Art on the right with a left fade. Body-colour rail: 56px-wide vertical pill on `s2` with `shadow-rail`, 28px swatches, selected = `--swatch-on`.

---

## 4. Data mapping (real model)

| Model field | UI |
|---|---|
| `kind: 'gacha' \| 'claw'` | Facts line and meta: "Gacha" / "Claw". Price unit is `/ pull` for gacha and `/ play` for claw. Copy: "Pull" vs "Play" on the CTA, "Turn the crank" vs "Drop the claw" (d). **Claw** adds a grip line to the play card `.ev` column ("Grip 62%") and a "grip" note in the hint. The grip % is shown only on the machine page, never on the card. |
| `oddsMode: 'box'` | Odds = `remaining_i / remainingTotal`, recalculated after every pull (they drain). Show the stock bar + "142 / 200 left", the tier column `left / total`, and the **box map** + note "Pull a common and the jackpot odds go up a little…". Section title "Every capsule, counted." |
| `oddsMode: 'fixed'` | Each tier has a fixed `p%`. The rest is a loss, so append a muted **"No prize"** row (no icon, `tx3`, odds = `100 − Σp`). Hide the box map and show the EV block only. Replace "left / total" with `qty left` (prize stock) and use "odds" in the header, not "odds now". The stock bar shows prize inventory remaining. |
| `price` + `mint` | SOL (9 decimals) or any SPL token. Format as `amount / 10^decimals`, trim trailing zeros, max 4 significant decimals below 1 (`0.25`, `0.0005`), thousands separators. Symbol comes from token metadata, and a missing symbol falls back to `ABCD…WXYZ`. Never hardcode "USDC". |
| prize `{type: 'sol'\|'spl'\|'nft', image, name, qty, rarity 0..3}` | Tier icon: SOL/SPL use a coin ring labelled with the symbol (or the token logo if one exists). NFT uses the image. `rarity` → tier colour/label (0 common, 1 rare, 2 epic, 3 legendary). `qty` → "1,000,000 BONK" for tokens, the name for NFTs. "Top prize" on the card = the highest-rarity prize. |
| `status: 'draft'` | Not listed publicly. On "My machines" and the creator view, use a neutral badge "Draft" (white dot). The play card CTA becomes a disabled "Not live yet". |
| `status: 'live'` | Default. Badges by heuristic: `livex` "N playing" when there is activity in the last 60s, `hot` by 24h pulls, `new` if under 48h old, `amber` "Almost gone" below 15% left. Only one badge, in that priority. |
| `endsAt` (live) | Meta line "ends in 2d 4h". Below 24h, use the amber badge "Ends in 5h". |
| `status: 'ended'` / sold out | `.card.out` treatment. Badge "Sold out" (box empty) or "Ended" (date passed). The overlay says "All popped" or "Machine closed". The machine page CTA is replaced by `btn-q` "Collect" if the user has anything to claim, otherwise the play card shows "This machine has ended". |

### Credits → pulls → Collect, inside the play card
1. **Buy (one signature)**: the qty pills `×1/×5/×10` choose N. The CTA reads `Pull ×N · {N×price} {SYM}`. One wallet signature buys N credits.
   Loading: "Confirm in wallet…" → "Buying credits…".
2. **Gasless pulls**: once credits exist, the `.p-row` right column swaps to the credit counter, `3 credits left` (Bricolage 20/800), and the
   CTA becomes **`Pull · 1 credit`**. Each pull takes ~0.5s through VRF and needs no signature. While it runs, the CTA is in its loading state ("Rolling…") and the stage plays the pull flow (§6).
   Result: the `.pop` card updates, a toast fires, and the feed gets a row. Keep the qty pills visible for topping up, and show them as "+5 / +10" while credits remain (d).
3. **Collect**: a `btn-q` full width under the CTA (and in the wallet menu): "Collect · 2 prizes + 3 unused credits (3 USDC)". It claims the prizes and refunds unused credits in one tx.
   It is the only secondary action in the play card, so it does not compete with the pink CTA. Hide it when there is nothing to collect.
4. `.p-hint` stays: "Loot escrowed · result in ~0.5 s via MagicBlock VRF". The mockup says "~1 s", so update it to the measured value.
5. Disconnected: the CTA becomes "Connect wallet to pull" (still pink, since it is the one CTA).

---

## 5. Responsive

| Breakpoint | Layout |
|---|---|
| ≥1440 | As designed: container 1280, gutters 80. |
| 1280–1439 | Fluid: `max-width:1440; padding-inline: clamp(16px, 5.5vw, 80px)`. Machine top grid `minmax(0,1.2fr) minmax(380px,1fr)`. |
| 1024–1279 | Grid 3 → **2** columns (gap 48/24). Hero h1 `clamp(56px, 6.4vw, 92px)`. Hero art width 60%, toast pinned inside the art. Prizes 5 → 3. Odds/fair sections stack to 1 column. |
| 768–1023 | Machine page: **stage stacks above** the title/play card (stage `aspect-[4/3]`, radius 24). Header nav collapses into a menu button (pill, 44px) opening a sheet with the same pills. Seg sort becomes a `select`-style pill. |
| <768 | Grid **1** column (tile keeps 3:4, max-width 480 centred). Gutter 16. Hero becomes art-on-top then copy, h1 `clamp(44px, 11vw, 56px)`, stats wrap. Filters row scrolls horizontally (`overflow-x:auto`, no scrollbar, edge fade). Section gap 72. Box map dots 12px, gap 5 (20 columns still fit at 360px: 20×12+19×5=335). Feed/proof rows wrap the link under the text. Prizes are a horizontal scroll-snap row. |
| <768 machine page | **Sticky bottom Pull bar**: `fixed bottom-0`, `bg rgba(12,9,20,.92)` + backdrop-blur, padding `12px 16px calc(12px + env(safe-area-inset-bottom))`. It contains the compact qty pills + `btn-p` (h56). It appears once the in-flow play card scrolls out of view (IntersectionObserver), so there is never more than one pink CTA on screen. The pop card moves below the stage, and the hotspot tag is hidden (the hotspot dot stays). |

Always: min tap target 44×44 (pills already are). Never allow horizontal page scroll. Header: logo + wallet pill (balance hidden below 400px, address only) + menu.

---

## 6. Motion

| Thing | Spec |
|---|---|
| Base | 150ms for colour/bg on pills and links; 200–240ms `cubic-bezier(.2,.8,.2,1)` for transforms. |
| Card hover | tile `translateY(-4px)` + image `scale(1.03)`, 240ms. |
| CTA hover / press | `-1px` lift + glow up / `scale(.98)`, 120ms. |
| Live dot | Pulse the outer ring: `box-shadow` 4px → 8px at alpha .16 → 0, 2s ease-out infinite. Hotspot `ping`: `50%{box-shadow:0 0 0 12px rgba(43,228,255,.04),0 0 18px rgba(43,228,255,.5)}` 2s. |
| Toast | Enter: `translateY(12px) scale(.96)` → 0, 320ms `cubic-bezier(.34,1.56,.64,1)`. Idle `bob`: `50%{translateY(-6px)}` 4s ease-in-out. Exit fade 200ms, auto-dismiss 5s. |
| Number tick | Stock count, odds %, EV and balance tween over 400ms ease-out (tabular nums keep the width stable). The bar width transitions 400ms. Odds rows that change flash `tx` → `tx2` once. |
| Feed row | New row slides in at the top: `translateY(-8px)`, opacity 0 → 1, 240ms. The other rows shift down. |
| **Pull flow** (~1.6s total, the VRF result arrives in ~0.5s) | 1) **Crank** 0–400ms: the handle turns 360° (or, with a 2D image, the hotspot ring spins and the stage nudges `rotate(-1deg)`), ease-in-out. 2) **Capsule drop** 400–800ms: a symbol.svg ball falls to the chute with gravity `cubic-bezier(.5,0,.75,0)` plus a small 2-step bounce. Hold here until the VRF result arrives (spin the ball slowly if it takes more than 800ms). 3) **Pop open at the seam** 800–1100ms: the lid lifts up and right (`translate(14px,-18px) rotate(12deg)`) with `ease-pop`, and 3 seam-flash strokes draw (`stroke-dashoffset`) in the tier colour. 4) **Reveal** 1100–1600ms: the prize scales 0.6 → 1 and hops; the title types in ("Ooh, a Rare!"). Legendary adds an amber flash on the stage and the jackpot glow. The `.pop` card then shows the result. With multiple credits, auto-chain pulls at 1 per ~1s, with "Skip" as `lnk`. |
| Reduced motion | `@media (prefers-reduced-motion: reduce)`: disable bob, hop, ping, pulse and the hover lifts. The pull flow becomes a 150ms crossfade to the result. Number ticks jump. Keep all colour/state changes. |

---

## 7. Logo usage (`design/logo/`)

| File | Use |
|---|---|
| `logo.svg` (viewBox `-222 -75 1033.39 208`) | Full-colour lockup with built-in clear space. OG images, marketing. |
| Inline header lockup (tight viewBox `-192 -45 973.39 148`, paths from home.html) | Site header, ball 30px. Inline it so the classes can drive forced-colours. |
| Inline footer mono (small-cut ball, `tx2` fill) | Site footer, ball 24px. |
| `symbol.svg` | The ball alone at ≥32px: avatars for the brand, empty states, the pull-flow capsule, the popped capsule halves. |
| `favicon.svg` | **≤24px only** (small cut: wider seam gap 0.18 and a bolder glint). Browser tab icon. |
| `icon.svg` (1024, Night Ink tile, r 22%) | App icon source. |
| `wordmark.svg` / `wordmark-on-light.svg` | Word only, when the ball is already present nearby. |
| `logo-on-light.svg`, `symbol-on-light.svg`, `favicon-on-light.svg` | Light backgrounds: ball `#E31C6E`, lid and letters Night Ink `#16101F`. |
| `mono-white.svg`, `mono-black.svg`, `symbol-mono-*`, `favicon-mono-black.svg` | One-colour uses (print, partner strips, forced colours). |
| `png/favicon-16/32/48.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` | Copy to `app/src/app/` (`icon.svg` → `app/icon.svg`, `apple-touch-icon.png` → `app/apple-icon.png`) and `public/` for the manifest (192/512). |
| `png/logo-1200.png` | OG / social card. |

Rules:
- Clear space is at least **½ ball diameter** on all sides. The `logo.svg` viewBox already includes it. Minimum size: ball 16px (with `favicon.svg`); full lockup ball 20px.
- Colours are exact: base Capsule Pink `#FF3B8D`, lid and letters Shell Cream `#FFF1DE` (**not** the page white `#F8F4FF`).
- **Never** recolour to red-over-white (that reads as a Poké Ball). Never add glow or neon to the logo in UI. Never rotate the ball or stretch it. Never place the full-colour mark twice per page (the header is full colour, the footer is mono).
- The full-colour pink ball is the only pink ball in the header. Identicons are violet.

---

## 8. File map (`design/`)

```
design/
├── DESIGN_HANDOFF.md        ← this file
├── pages/
│   ├── home.html            ← ground-truth CSS + markup: header, hero, toast, filters, grid, card, create band, footer
│   ├── machine.html         ← ground-truth: wallet pill, stage, pop card, play card, tiers, box map, EV calc, proof, feed, prizes
│   ├── ART.md               ← direction, rules, clutter audit, logo notes, image prompt template
│   └── img/hero.jpg, m1..m8.jpg   ← renders (hero 2048×1152; thumbs 1152×1536, 3:4)
├── shared/prizes/*.webp     ← 12 Capsule Critter prize images (rain-duck, astro-hamster, …)
├── shots/                   ← home.png, home-top.png, machine.png, machine-top.png (1440 wide reference)
├── logo/                    ← SVG kit (§7), geometry.json, sheet.png (overview), png/ (favicons, app icons, 1200 logo)
└── ref/                     ← ov-s2-spotlight*.jpg (original direction boards)
```
The app already has `public/critters`. Put the machine renders in `public/machines/` and serve them through `next/image` with `sizes` set for 3/2/1 columns.
