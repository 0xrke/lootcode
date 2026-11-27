import type { ComponentType } from "react";

import type { MachineStyle } from "@lootcade/sdk";

/** `MachineStyle` from docs/INTERFACE.md §5 (sdk/src/style.ts). */
export type { MachineStyle };

/** 0 = GACHA, 1 = CLAW (2+ reserved for future kinds). */
export type MachineKind = 0 | 1;

export interface PrizeVisual {
  index: number;
  label: string;
  rarity: 0 | 1 | 2 | 3;
  image?: string;
  color?: string;
}

/** `prizeIndex: null` = lose / miss / empty capsule. */
export interface PlayOutcome {
  results: { prizeIndex: number | null }[];
}

export type MachinePhase = "idle" | "busy" | "ready" | "playing";

/** What the machine finished presenting. `aborted` = the round was cancelled (no prize shown). */
export interface StageResult {
  prizeIndex: number | null;
  aborted?: boolean;
  /** Position inside a `playMany` run. */
  multiIndex?: number;
}

export interface MachineStageHandle {
  /**
   * Legacy one-shot: animates a known outcome. GACHA → `playMany(results)`; CLAW → starts a round when none is
   * running, drops the claw where it is and resolves each result. Always settles.
   */
  play(outcome: PlayOutcome): Promise<void>;
  /**
   * The chain decided the running single round (gacha turn / claw drop). Settles once the machine has
   * presented it (the `onResult` moment), or right away when nothing is running / no 3D.
   */
  resolve(r: { prizeIndex: number | null }): Promise<StageResult>;
  /** The pull failed: the machine calms down without a prize (claw goes home empty, gacha closes). */
  abort(): void;
  /** GACHA: animate up to 10 already-known results back to back. */
  playMany(results: { prizeIndex: number | null }[]): Promise<{ aborted: boolean; count: number }>;
  /** GACHA: turn the crank (as if the player did) → `onTurnStart`. Resolves false when a turn is not possible. */
  turn(): Promise<boolean>;
  /** CLAW: drop now (same as the DROP button) → `onDrop`. False when not steering. */
  drop(): boolean;
  /** Back to attract mode, refilled. */
  reset(): void;
  /** PNG still of the current scene (null without 3D). */
  snapshot(size?: { width?: number; height?: number }): Promise<Blob | null>;
}

export interface MachineRenderer {
  name: string;
  /** true = steering overlay + timer + DROP button (claw). */
  interactive: boolean;
  Card2D: ComponentType<{ style: MachineStyle; className?: string }>;
}
