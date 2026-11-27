# lootcade UI kit (2B Neon Spotlight)

Source of truth: `design/DESIGN_HANDOFF.md` (wins on conflicts), `design/pages/ART.md`, `design/pages/*.html`, `design/shots/*.png`.
Live gallery: **`/dev/ui`** (dev only). Tokens live in `app/src/app/globals.css` (`@theme`).

## Hard rules
- **One pink CTA per view** (`<Button>` default variant / `.btn-p`). Everything else is `secondary`, `ghost`, `link` or a pill.
- **Glow is rationed**: CTA, cyan live dots, the jackpot number (`.text-jackpot`), renders. Nothing else glows.
- **Tone shifts, not borders**: `bg-s1` on `bg-bg`, radius 24 (`rounded-card`) / 28 (`rounded-panel`) / 32 (`rounded-stage`). 1 px `border-line` only between rows of a list.
- **Pills for every control** (`rounded-full`, ≥ 44 px tall).
- Colour semantics: **cyan = live only**, **amber = legendary/jackpot only**, **pink = CTA + brand only**, errors = `text-error` (never pink), avatars violet.
- Never fake data. Unknown → short address, omit, or an honest metric.
- No horizontal scroll at 360–390 px.

## Layout
- `.wrap` — the page container: `max-width 1440; padding-inline clamp(16px, 5.5vw, 80px)` → 1280 content at 1440, 16 px gutters on phones.
  `<main>` in `layout.tsx` is full-width (`flex-col`); **each page wraps itself** in `.wrap` (hero sections can go full-bleed and put `.wrap` inside).
  The page.tsx files currently wrap their view in `<div className="wrap py-6 md:py-8">` — replace that when you rebuild a page.
- Header (`components/layout/Header.tsx`): 88 px row, logo · nav pills (Explore / Create machine / My machines / Activity) · Faucet (devnet) · wallet. Nav folds into a menu sheet below 1280 px (`xl`). Not sticky.
- Footer (`components/layout/Footer.tsx`): border-top `line-ftr`, mono lockup in `tx2`, links, devnet note. Starts 120 px (72 on phones) below content.
- Spacing: 8 px rhythm; 120 px between sections on desktop, 72 px on phones.

## Tokens (Tailwind classes)
| Group | Classes |
|---|---|
| Room | `bg-bg` #0C0914 · `bg-s1` #15101F · `bg-s2` #1D1729 · `bg-s3` #282139 · `bg-shot` #140D20 (image tiles) · `bg-stage` #0A0712 |
| Lines | `border-line` #211A2E (row dividers) · `border-line-ftr` · `bg-track` #2B2340 (bar track) · `line-strong` #3A3050 |
| Text | `text-tx` #F8F4FF · `text-tx2` #C7BEDD · `text-tx3` #A89EC4 · `text-on-light` (on white pills) |
| Accents | `bg-pink-fill` #D81B78 (CTA) · `pink` #FF3D9A (glow, hot dot) · `text-pink-text` #FF6CB4 · `cyan` #2BE4FF · `amber` #FFB547 · `new` #A6E36B · `text-error` #FF6E7F · `text-success` |
| Tiers | `text-tier-0..3` / `bg-tier-0..3` (common #D3CBEA, rare #3FE0FF, epic #FF6EC7, legendary #FFB547); aliases `common rare epic legendary` |
| Brand | `capsule` #FF3B8D · `cream` #FFF1DE (logo only) · `m1..m8` (fallback machine lights) |
| Radius | `rounded-xs` 12 · `rounded-sm` 14 · `rounded-md` 20 · `rounded-card` 24 · `rounded-toast` 22 · `rounded-panel` 28 · `rounded-stage` 32 · `rounded-full` |
| Shadow | `shadow-cta` · `shadow-float` (toast/pop/menus) · `shadow-rail` · `shadow-live` · `shadow-live-badge` · `shadow-hotspot` · `shadow-jackpot` · `shadow-swatch-on` |
| Fonts | `font-sans` Plus Jakarta Sans (default, tabular-nums on body) · `font-display` Bricolage Grotesque |
| Motion | `ease-out-soft` · `ease-pop` · `animate-live-pulse` · `animate-bob` · `animate-ping-hot` · `animate-toast-in` · `animate-shimmer` |

Note: `rounded-xs/sm/md` are **redefined** (12/14/20 px, Tailwind defaults were 2/4/6); use `rounded-lg`/`rounded-xl`/`rounded-2xl` (8/12/16) for small inner tiles.

`zinc-*` is **remapped** to the room palette as a bridge so not-yet-rebuilt screens look on-brand. Don't use zinc/violet/etc in new code.

## CSS component classes (globals.css)
`.d` display face (Bricolage, −0.02em) · `.mono` address style (Jakarta 700, +0.01em — not a mono font) ·
`.btn-p` (60 px pink CTA) · `.btn-q` (48 px raised pill) · `.lnk` (quiet link + chevron svg) ·
`.chip` filter pill (`.on` / `aria-pressed=true` → white; `<span class="count">`) · `.seg` segmented track (child `.on`/`aria-checked`) ·
`.chip-img` overlay pill on images/stage · `.live` (+`.pulse`) cyan dot · `.text-jackpot` · `.input` (pill input/select/textarea) ·
`.skeleton` shimmer · `.no-scrollbar` · logo fills `.lk-b .lk-l .lk-m`.
Tailwind utilities override these (e.g. `className="btn-p h-16 w-full"`).

Type scale (from the handoff): hero h1 Bricolage 92/800 lh .95 −.024em (`clamp(44px,11vw,56px)` phones) · machine h1 68 · band h2 60 · section h2 48 · explore h2 44 · EV 80 · play price 44 · stats 30/700 · card name 27/700 · lede 20 · sub 18 · CTA 18–19/800 · body 16 · nav/chips 15/600 · small 14 · min 13.

## Primitives (`@/components/ui/primitives`)
```ts
Button({ variant?: "primary"|"secondary"|"ghost"|"danger"|"link" = "primary", size?: "sm"|"md"|"lg"|"xl" = "md",
         loading?, arrow?, ...button props })          // primary lg = hero CTA 60px, xl = 64px full-width play CTA
LinkButton({ href, variant = "secondary", size, arrow, ...Link props })   // next/link styled as a button
buttonClass({ variant, size, className })               // class string for custom elements
Spinner({ className })
Card({ className, style })                              // s1, radius 24
Panel({ size?: "panel"(28)|"stage"(32), as?, className, style })
Section({ title, actions?, className })                 // Panel + Bricolage 22 heading row
Heading({ level?: 1|2|3, as?, className })              // 1 = 68 machine h1, 2 = 48 section, 3 = 44 explore (all clamp() on phones)
Badge({ color?, overlay?, className })                  // pill + 8px dot. colors: hot new amber live sold neutral error
                                                        //   (legacy: gray violet green red sky). overlay = on-image .badge
Pill({ on?, count?, href?, ...button props })           // filter chip; button (aria-pressed) or Link
Seg({ options: {value,label,disabled?}[], value, onChange, label, className?, itemClassName? })  // radiogroup + arrow keys
LiveDot({ pulse? })                                     // cyan = live only
Avatar({ size = 26, label? })                           // violet identicon
TierLabel({ rarity, children? }) · TierDot({ rarity, size })   // legendary dot gets the jackpot glow
TIER_NAMES · TIER_COLORS · TIER_TEXT · TIER_BG · TIER_REVEAL ("Nice, a Common" … "JACKPOT!")
Stat({ value, label, size?: "sm"|"md"|"lg" })           // Bricolage number over 14px tx2 label
ProgressBar({ value, max, size?: 4|6|8, color?, label? })  // fill = color ?? var(--c) ?? tx; track #2B2340
Empty({ title?, children?, action? }) · ErrorNote({ children }) · Note({ children, icon?: "info"|"shield-check"|"clock" })
Skeleton({ className })
ExtLink({ href, icon?, ... })                           // new tab, underlined; icon adds ↗
Field({ label, hint?, children }) · inputCls (= "input")
```
Use `TIER_COLORS` (design values), **not** `RARITY_COLORS` from `@/components/machines` (3D adapter palette).

## Other building blocks
- `@/components/ui/icons` → `<Icon name="arrow-right" className="h-5 w-5" />`. Names: arrow-right/left, chevron-right/left/down, wallet, external, check, copy, drop, swap, logout, menu, close, shield-check, info, alert, plus, minus, refresh, clock, sparkle, gift, trash. 24-unit stroke 1.9 set, aria-hidden.
- `@/components/ui/machineColor` → `machineColor(style)` (body colour, or LED when the body is too dark) and `machineVars(style)` → `style={{'--c': …}}` for bars/pools. Machine colour comes from the machine's own `MachineStyle`, not a hash.
- `@/components/brand/Logo` → `LogoLockup({height=30})` (header, full colour, once per page), `LogoMono({height=24})` (fill = currentColor; footer uses `text-tx2`), `LogoSymbol({size})` (ball, ≥ 32 px: empty states, capsule art). Never add glow/recolour.
- `@/components/ui/Toasts` → `useToasts().push({ kind: "info"|"pending"|"success"|"error", title, detail?, link?, art?, rarity? })`, `update`, `dismiss`, `tx(title, sig, layer)`. `art` + `rarity` = win toast (60 px tier-tinted tile). Container stays `[aria-live=polite] > [role=status|alert]` (e2e reads it). On phones toasts sit 96 px above the bottom (room for a sticky Pull bar).
- `@/hooks/useWalletBalance` → `{ data: { lamports, tusdc: bigint|null } }` (one RPC call, 45 s refresh). Dispatch `window.dispatchEvent(new Event(BALANCE_EVENT))` after a tx that moves funds (success toasts with an L1 link already do this).
- `ErrorView` (route error boundaries) and `app/not-found.tsx` are already styled.

## e2e hooks to keep (scripts/ui-e2e.mjs)
`.wallet-adapter-button` (header wallet trigger; its text includes the address prefix when connected) · `main` · `[aria-live=polite] > [role=status|alert]` toasts ·
`[data-testid=machine-stage]` + `data-phase` · button names "1. Type"…"6. Review", "Create, fund…", "Buy ×5", "Collect prizes…", "Withdraw …tUSDC", "Insert coin…", `[data-testid=claw-drop]` (DROP), "Mint a starter pack" ·
texts "Everything here is test money", "Steer the claw, then DROP!", heading "Your wallet", `h3:has-text('Your results') + ul > li`, "Credits" label + sibling span,
and the /me row `div.flex.flex-wrap.items-center.gap-4` containing the machine link. Grep the script before renaming anything.
