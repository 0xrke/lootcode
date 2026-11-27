import { describe, expect, it } from "vitest";
import { DEFAULT_STYLE, decodeStyle, encodeStyle, type MachineStyle } from "../src/style";

describe("style codec (§5)", () => {
  const s: MachineStyle = {
    version: 1, body: "#112233", accent: "#aabbcc", trim: 2, size: 3, led: "#010203",
    palette: ["#ff0000", "#00ff00", "#0000ff"], globe: 1,
  };
  it("encodes the exact byte layout", () => {
    const b = encodeStyle(s);
    expect(b).toHaveLength(64);
    expect(b.slice(0, 13)).toEqual([1, 0x11, 0x22, 0x33, 0xaa, 0xbb, 0xcc, 2, 3, 1, 2, 3, 3]);
    expect(b.slice(13, 22)).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255]);
    expect(b.slice(22, 31)).toEqual(new Array(9).fill(0));
    expect(b[31]).toBe(1);
    expect(b.slice(32)).toEqual(new Array(32).fill(0));
  });
  it("round-trips", () => {
    expect(decodeStyle(encodeStyle(s))).toEqual(s);
    expect(decodeStyle(Uint8Array.from(encodeStyle(DEFAULT_STYLE)))).toEqual(DEFAULT_STYLE);
  });
  it("6-color palette fills bytes 13..31", () => {
    const six = { ...s, palette: ["#010101", "#020202", "#030303", "#040404", "#050505", "#060606", "#070707"] };
    const b = encodeStyle(six);
    expect(b[12]).toBe(6);
    expect(b[30]).toBe(6);
    expect(b[31]).toBe(1);
    expect(decodeStyle(b).palette).toHaveLength(6);
  });
  it("accepts #rgb shorthand and uppercase", () => {
    expect(decodeStyle(encodeStyle({ ...s, body: "#FA0" })).body).toBe("#ffaa00");
  });
  it("rejects invalid colors on encode", () => {
    expect(() => encodeStyle({ ...s, body: "red" })).toThrow();
  });
  it("zero / unknown version decodes to default", () => {
    expect(decodeStyle(new Array(64).fill(0))).toEqual(DEFAULT_STYLE);
    expect(decodeStyle([9, ...new Array(63).fill(7)])).toEqual(DEFAULT_STYLE);
  });
});
