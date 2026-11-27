// look v4: unit tests of the colour → style derivation.
// Run: cd /Users/rk/Projects/lootcade/scripts && node_modules/.bin/tsx --test ../app/src/lib/style/derive.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveStyle, LOOK_SWATCHES, lookColors, machineLook, normalizeColors } from "./derive";
import { hexToOklch } from "./themes";

const HEX = /^#[0-9a-f]{6}$/;
const kinds = [0, 1] as const;

test("every swatch, 1–3 colours, both kinds: valid on-chain fields", () => {
  for (const kind of kinds)
    for (const a of LOOK_SWATCHES)
      for (const b of [undefined, ...LOOK_SWATCHES.map((s) => s.hex)])
        for (const c of [undefined, "#2fd6a4"]) {
          const d = deriveStyle(kind, [a.hex, b, c].filter((x): x is string => !!x));
          const s = d.style;
          for (const v of [s.body, s.accent, s.led, d.tone.key, d.tone.rim]) assert.match(v, HEX);
          assert.equal(s.palette.length, 6);
          s.palette.forEach((p) => assert.match(p, HEX));
          assert.ok([0, 2].includes(s.trim));
          assert.equal(s.globe, 0);
        }
});

test("picks lead the palette and round-trip through lookColors", () => {
  for (const kind of kinds)
    for (const cs of [["#ff5ca3"], ["#2f6bff", "#ffc933"], ["#121016", "#d9a93a"], ["#8b5cf6", "#22d3ee", "#ffc933"], ["#ffffff"], ["#fde8f0", "#123456"]]) {
      const d = deriveStyle(kind, cs);
      assert.deepEqual(d.style.palette.slice(0, d.colors.length), d.colors);
      assert.deepEqual(lookColors(kind, { ...d.style }), d.colors);
      assert.deepEqual(machineLook(kind, d.style).style, d.style);
    }
});

test("ratios: 6 / 4+2 / 4+1+1, neutral main hands its share to the accent", () => {
  const count = (pal: string[], cs: string[]) => {
    // nearest pick by OKLCH hue/lightness family: count each colour's own ladder through the derivation itself
    return cs.map((c) => pal.filter((p) => deriveStyle(0, [c]).style.palette.includes(p) || p === c).length);
  };
  assert.deepEqual(count(deriveStyle(0, ["#ff5ca3", "#22d3ee"]).style.palette, ["#ff5ca3", "#22d3ee"]).map((n) => n >= 2), [true, true]);
  const bg = deriveStyle(0, ["#121016", "#d9a93a"]).style;
  // black + gold: 2 dark balls, 4 gold ones, gold trim
  assert.equal(bg.palette.filter((p) => hexToOklch(p)[1] < 0.04 && hexToOklch(p)[0] < 0.6).length, 2);
  assert.equal(bg.trim, 2);
  assert.equal(bg.body, "#121016");
});

test("rules: warm → gold trim, cool → chrome; very light main → deeper body; yellows never muddy", () => {
  assert.equal(deriveStyle(0, ["#ff7a1a"]).style.trim, 2);
  assert.equal(deriveStyle(0, ["#2f6bff"]).style.trim, 0);
  assert.equal(deriveStyle(0, ["#ff5ca3"]).style.trim, 0);
  const pale = deriveStyle(0, ["#ffe4ee"]).style.body;
  assert.ok(hexToOklch(pale)[0] < 0.8);
  for (const y of ["#ffc933", "#ffe14d", "#d9a93a"]) for (const p of deriveStyle(0, [y]).style.palette) assert.ok(hexToOklch(p)[0] >= 0.6 || p === y, `${y}: ${p} too dark`);
});

test("legacy styles map to 1–2 colours", () => {
  // Gold Rush: black body + gold accent → black + gold
  assert.deepEqual(lookColors(0, { body: "#0b0b0d", accent: "#d4af37", led: "#ffd77a", trim: 2, globe: 0, palette: ["#d4af37", "#1a1a1a"] }), ["#0b0b0d", "#d4af37"]);
  // Cherry Pop: red body, white accent / LED, rainbow balls → one hue
  assert.deepEqual(lookColors(0, { body: "#c8102e", accent: "#f4f4f4", led: "#ffffff", trim: 0, globe: 0, palette: ["#ff4d6d", "#ffb703", "#8ecae6"] }), ["#c8102e"]);
  assert.equal(normalizeColors([]).length, 1);
});
