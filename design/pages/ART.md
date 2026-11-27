# s2-spotlight — 2B Neon Spotlight (Afterhours calm, Night Shift colour)

Idea: Afterhours' structure, with Night Shift's colour. Every machine stands alone on a dark stage like a toy
launch, lit by neon: a hot-pink key light from one side and a cyan rim light from the other, its own LEDs on.
The page itself stays calm and dark with lots of air. Colour comes from the machines, the one pink button and the
live dots. Friendly, rounded and a little candy-like, never luxury.

## Palette (violet-black room, candy neon light)
- Room: #0C0914 page · #15101F tone-shift surface (cards, panels) · #1D1729 raised (pills, inputs) · #2A2238 hairline (rare)
- Text: #F8F4FF primary · #C7BEDD secondary · #A89EC4 tertiary (all >= 4.5:1 on #15101F)
- Hot pink (primary CTA, one per view): fill #E8217F, glow #FF3D9A, white label (>= 4.5:1)
- Cyan (live only): #2BE4FF · Amber (jackpot / legendary only): #FFB547
- Tiers: Legendary #FFB547 amber · Epic #FF6EC7 pink · Rare #3FE0FF cyan · Common #D3CBEA lilac-white
- Machine light (bar fills + a faint pool under each image): m1 #FF4A63 · m2 #8E6BFF · m3 #A6E36B · m4 #FF8A2A ·
  m5 #FF8FD6 · m6 #4C83FF · m7 #4FF2C6 · m8 #FFC94A

## Type (2 families)
- Bricolage Grotesque 700–800 (normal width, tight tracking): headlines, machine names, hero numbers. (The wordmark is
  now the L12 logo, see "Logo" below.)
  A friendly grotesk with some quirk, not expanded and not a serif.
- Plus Jakarta Sans 400–800 with tabular figures: all UI copy and every number (price, left, odds, EV).
- No third face. No mono, no LED/pixel fonts, no neon-tube logo.

## Layout system
- 1440 artboard, 1280 container (80 px gutters), 8 px rhythm, 96–120 px between sections, body 16 px, labels >= 13 px.
- Home: header (no stats bar) → split hero (headline, one sentence, pink CTA + quiet link, 3 numbers inline; Cherry Pop
  render on the right in its own neon pool) → one filter row → 3-column grid (8 machines + 1 sold-out) → one create band
  → one-line footer. No extra section unless it earns its place.
- Machine page: left a big stage (render, Live 3D chip, camera pills, crank hotspot, popped-capsule last result);
  right the title, play card and a compact 4-tier list, all inside the first 900 px. Below that, three sections:
  odds & value (200-capsule box map + EV maths) · "Proof in every pull" (your last pull as a 4-step on-chain receipt:
  paid → VRF roll → 1 of 143 picked → 142 stay locked) + recent pulls · prizes.

## Card anatomy (no box: image tile + text on the page)
- Image tile 3:4, radius 24, the render's own neon light is the only glow. At most one badge pill top-left.
- Name (Bricolage 24) left, price on the right · one facts line: type · top prize · creator · thin 4 px bar in the
  machine's colour + "142 / 200 left". Nothing else.

## Simplicity rules, applied
- Glow only on the renders, the pink CTA, live dots and the jackpot number. Cards, panels and filters have no outlines.
- Surfaces are tone shifts (#15101F on #0C0914) with radius 24–32, not borders. Pills for every control.
- Clutter audit after every render pass. Delete anything that does not help someone pick or play a machine.

## Warmth
- Rounded geometry (24 px cards, 32 px panels, pill buttons) and a friendly grotesk.
- Short, playful copy: "Pop a capsule. Keep the loot.", "Turn the crank", "Ooh, a Rare!".
- One delightful moment per page. Home: a win toast with a Capsule Critter next to the hero machine. Machine page: the
  last result shown as a capsule popping open with Rain Duck jumping out; the same pull is then traced step by step
  in the proof receipt below.

## Review pass (fresh-eyes CD)
- Create band: the colour picker covered Matcha Mini's foot. It is now a vertical "Body" rail to the right of the machine.
- Hero toast was 24 px past the container edge. It is now right-aligned with Connect wallet, and the render moved 30 px left for clearance.
- Display tracking loosened (-.034/-.045em to about -.02/-.03em): letters in "capsule" and "loot" no longer touch, and it reads friendlier.
- "Fair by design" (3 icons + title + text) replaced by a 4-step receipt of your last pull with Explorer / Verify / Vault links.
- Removed the duplicated "1 / 5 / 10 USDC" sub-labels on the ×1/×5/×10 pills (the Pull button shows the total), one
  feed row (5 now, balancing the 4-step receipt), and the repeated "312 live" in the grid subtitle.
- Decorative coin "USDC" text is aria-hidden. No images regenerated (0 extra generations).

## Image plan (gpt-image-2, 11 of 11 generations used)
- 8 thumbnails, 1152x1536 (3:4), medium, -i the Night Shift thumbnail for the machine's identity only. Consistent catalog on the first pass.
- m1 Cherry Pop retaken (machine filled the whole frame): -i Night Shift m1 plus -i my m3 as the framing reference, then
  cropped 75% so its scale sits between Matcha Mini and the claws. m7 Mint Condition retaken the same way (a mini claw
  looked as big as Midnight Grab) and cropped 85%.
- hero.jpg: Cherry Pop, 2048x1152, high, -i my m1 retake. Used on the machine-page stage and, shifted right with a left
  fade, as the home hero. The create band reuses m3 (lots of air) behind a body-colour picker.

Prompt template (only SUBJECT / STAGING / NAME change):
Photorealistic high-end 3D product render, physically based materials, ray-traced reflections, glossy lacquer, real glass,
near-photoreal CG. Image 1 is ONLY a design reference for the machine itself (shape, colours, proportions, name plate):
completely replace its environment, background, lighting and camera. Vertical 3:4 catalog shot, identical virtual camera
for every machine in this series: eye-level camera, 3/4 front view (front turned ~30° to the left), 50 mm lens,
machine centred and fully in frame from foot to top, generous empty dark space around it.
SETTING: the machine stands completely alone on a dark seamless stage. Nothing else in frame: no other machines, no
cabinets, no signs, no walls, no windows, no bokeh, no city. Glossy black floor with a soft mirror reflection of the
machine and soft pink and cyan light reflections.
LIGHT: playful neon studio lighting. A hot-pink key light from the left side washes the left flank, a cyan rim light
from the right outlines the right edge, the machine's own LEDs / marquee / name plate glow, a faint coloured haze
(pink to violet) behind it, background falling off to deep violet-black. Colourful, clean, fun, upbeat: a toy
product launch at night, not moody, not luxury.
SUBJECT: {desc}. STAGING: {staging}.
No people, no hands, no text anywhere except the machine's own name plate / marquee spelled exactly "{NAME}",
no logos, no watermark, no UI.

## Clutter audit (final viewports)
- Home 0–900 px: L12 logo · 4 nav pills · Connect wallet · kicker (live dot + featured machine) · 2-line headline ·
  one sentence · pink CTA + "How odds work" · 3 numbers · render · one win toast · the grid heading. Removed: the stats
  bar above the header, live ticker, bulb borders, readout tables, the "3 steps" row in the create band (it repeated
  the sentence). No extra section was added.
- Machine 0–900 px: header + wallet · stage (Live 3D chip, Front/Side/Top, crank hotspot, popped-capsule card) ·
  meta line, title, stock bar · play card (price, EV/RTP, ×1/×5/×10, Pull, trust hint) · 4 tier rows. Removed:
  Watch/Share, breadcrumb, sound button, second CTA, a "shown before you pay" caption.
- Below the fold: odds & value (200-dot box map + EV maths) · fair play + recent pulls · prizes. Footer: one line.

## Logo (L12 Gacha Ball)
- Source: inline SVG with path data copied byte for byte from ../logos/L12-ball/ (logo.svg, symbol.svg, favicon.svg,
  wordmark.svg). Only CSS classes and placement transforms are added. No ids, no glow.
- Header (both pages): the full-colour lockup in a tight viewBox (-192 -45 973.39 148). Ball 30 px, x-height 20 px, stems
  about 4.9 px, the same weight as the old wordmark. It starts on the 80 px gutter, 48 px from the nav. It is lifted 2 px,
  so its x-height centres on the nav labels and its ink centroid sits on the 44 px row centre. top:0 was tested and
  rejected: the ball's box centres, but the word sags 2.6 px below the nav text.
- Footer (both pages): a quiet one-colour sign-off in --tx2, the footer's link colour, so the full-colour mark appears
  once per page. The ball is 24 px, so it uses the kit's small cut (favicon.svg ball plus wordmark.svg, ball placed with
  translate(-192 -45) scale(1.48)). That keeps a clean 2 px seam and a stronger glint at 1x.
- Colour: exact brand values, Capsule Pink #FF3B8D base and Shell Cream #FFF1DE lid and letters (--capsule, --cream),
  not the page's #F8F4FF. A lilac-white lid drifts toward pink under white, which is the Poké Ball family. Never red
  over white.
- Access: the logo link is named "lootcade" and is 44 px tall. The focus ring is offset 6 px so it clears the ink. Under
  forced colours (Windows High Contrast) every logo fill becomes LinkText, which gives the one-colour mark.
- Brand touch, machine page "Your last pull": the capsule is the logo ball. The symbol.svg base is turned -28° so the
  bowed seam becomes the bowl's rim, with a dark inside (#7E1747). The lid with its glint is lifted up and to the right,
  and Rain Duck stands in the base. The 3 seam-flash strokes take the pull's tier colour (Rare cyan here, matching the
  price line). Loot Gold is for a Legendary pull only, drawn as --leg #FFB547 so 2B keeps one yellow (no --gold token).
- Header identicon (and the "You" avatar in the feed) is violet, not pink, so the logo is the only pink ball in the
  header. It is not cyan, because cyan means live.
- Skipped: ball glyphs in the 200-capsule box map (noise in a chart for counting, and it would break the 150 KB limit),
  and a ball in place of the cyan live dots.
- Clutter audit (logo pass): the header has the same element count as before. The capsule card has 3 strokes in one
  tier colour instead of a 5-stroke multicolour burst. Still one pink CTA per view, and nothing new glows.
