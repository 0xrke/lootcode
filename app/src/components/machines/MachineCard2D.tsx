"use client";

import type { MachineKind, MachineStyle } from "./types";
import { getRenderer } from "./registry";
import { machineLook } from "@/lib/style/derive";

/** Lightweight inline-SVG silhouette for grids and cards (no WebGL). Unknown kinds fall back to GACHA. */
export function MachineCard2D({ kind, style, className }: { kind: MachineKind; style: MachineStyle; className?: string }) {
  const Card = getRenderer(kind).Card2D;
  // look v4: the silhouette in the machine's derived colour look, like the 3D stage and the stills
  return <Card style={{ ...style, ...machineLook(kind === 1 ? 1 : 0, style).style }} className={className} />;
}
