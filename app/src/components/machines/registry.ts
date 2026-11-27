import { ClawCard2D, GachaCard2D } from "./cards";
import type { MachineRenderer } from "./types";

/**
 * kind → renderer. Add new machine kinds here (INTERFACE.md: kind 2+ reserved); the 3D scene itself is mounted
 * by `mountMachine(kind, …)` in `embed.ts` (vendored vanilla three.js machines, loaded on demand).
 */
export const MACHINE_RENDERERS: Record<number, MachineRenderer> = {
  0: { name: "Gacha", interactive: false, Card2D: GachaCard2D },
  1: { name: "Claw", interactive: true, Card2D: ClawCard2D },
};

export function getRenderer(kind: number): MachineRenderer {
  return MACHINE_RENDERERS[kind] ?? MACHINE_RENDERERS[0];
}
