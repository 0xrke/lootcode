import { describe, expect, it } from "vitest";
import anchor, { AnchorProvider, Program } from "../src/anchor";

describe("anchor interop", () => {
  it("exposes Program / AnchorProvider", () => {
    expect(typeof anchor.Program).toBe("function");
    expect(typeof Program).toBe("function");
    expect(typeof AnchorProvider).toBe("function");
  });
});
