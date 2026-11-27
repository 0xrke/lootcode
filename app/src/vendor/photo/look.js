// look v2: the shared look-switch vocabulary of both embeds (background, pedestal, framing). New file.
// Plain ES module, no imports (three-free, so the host can import it on the server side too).
//
//   const look = normalizeLook(opts.look, { frame: 'close' });   // → { bg, pedestal, frame, bgColor }
//   embed.setLook({ bg: 'glow' })                                 // partial updates, same vocabulary
//
//   bg        'hall'     night arcade bokeh hall (default)
//             'hall-dim' the hall much darker and more blurred, the subject pops
//             'glow'     dark seamless studio sweep, soft pink haze left + blue haze right (design refs m1 / m2 / hero)
//             'off'      no background: transparent canvas (the host page / stage shows through), contact shadow,
//                        soft key-light shadow and a subtle floor reflection
//             'void'     'off' with no floor at all: just the contact shadow
//   pedestal  'plinth' (gacha: the glossy neon plinth, default) | 'none' (the machine stands on the floor / on nothing).
//             The claw has no pedestal and ignores it.
//   frame     'current' the framing as before; 'close' the machine fills the stage (claw: glass box + prizes, marquee
//             partly visible; gacha: globe + body, crank and chute visible); 'hero' 3/4 view, machine ≈ 90 % of the height
//   bgColor   optional CSS colour painted behind a transparent canvas (e.g. '#0c0914'); null = the host shows through

export const LOOK_BG = Object.freeze(['hall', 'hall-dim', 'glow', 'off', 'void']);
export const LOOK_PEDESTALS = Object.freeze(['plinth', 'none']);
export const LOOK_FRAMES = Object.freeze(['current', 'close', 'hero']);

const DEFAULTS = Object.freeze({ bg: 'hall', pedestal: 'plinth', frame: 'current', bgColor: null });

// look v2: the PRODUCTION defaults of each machine (taste panel of 2026-11-27 on the variant boards, owner feedback
// "the gacha is far away, needs a close-up like the claw; remove the pedestal"). Both embeds start from these when the
// host passes no look; the host's look and the dev URL switches (?bg=&pedestal=&frame=) override them per key.
//   gacha  'glow' sweep (the only bg that separates the globe: pink rim left, blue rim right), no pedestal;
//          live page 'close' = the globe close-up (it dollies down to the crank + chute while a pull runs);
//          display-only previews and card stills 'hero' (the whole machine fills the frame)
//   claw   'hall' (the owner's favourite play shots: neon bokeh in the side glass); live page 'close' (glass box +
//          prizes, then the round's play camera), previews and stills 'hero'
export const PRODUCT_LOOK = Object.freeze({
  gacha: Object.freeze({ bg: 'glow', pedestal: 'none', live: 'close', still: 'hero' }),
  claw: Object.freeze({ bg: 'hall', pedestal: 'plinth', live: 'close', still: 'hero' }),
});

/**
 * The production default look of a machine.
 * @param {'gacha'|'claw'} machine
 * @param {boolean} interactive  true: a live machine page; false: a display-only preview / still
 */
export function productLook(machine, interactive) {
  const p = PRODUCT_LOOK[machine] || PRODUCT_LOOK.gacha;
  return { bg: p.bg, pedestal: p.pedestal, frame: interactive ? p.live : p.still, bgColor: null };
}
const CSS_COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([^)]*\)|hsla?\([^)]*\))$/i;

/** True for the variants without a backdrop (alpha canvas). */
export const isTransparentBg = (bg) => bg === 'off' || bg === 'void';

/**
 * Merge `next` (partial, may be null / contain junk) over `base` (defaults when omitted). Unknown values keep the
 * base value, so a typo in a URL parameter never breaks a mount.
 * @param {object|null|undefined} next
 * @param {object} [base]
 * @returns {{bg:string, pedestal:string, frame:string, bgColor:string|null}}
 */
export function normalizeLook(next, base = DEFAULTS) {
  const b = { ...DEFAULTS, ...(base || {}) };
  const n = next && typeof next === 'object' ? next : {};
  const pick = (v, list, d) => (typeof v === 'string' && list.includes(v) ? v : d);
  let bgColor = b.bgColor;
  if ('bgColor' in n) bgColor = typeof n.bgColor === 'string' && CSS_COLOR.test(n.bgColor.trim()) ? n.bgColor.trim() : null;
  return {
    bg: pick(n.bg, LOOK_BG, b.bg),
    pedestal: pick(n.pedestal, LOOK_PEDESTALS, b.pedestal),
    frame: pick(n.frame, LOOK_FRAMES, b.frame),
    bgColor,
  };
}
