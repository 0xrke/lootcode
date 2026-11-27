/** Minimal typing of the vendored embeds (src/vendor/{claw,gacha}/EMBED.md) as used for stills. */

export interface EmbedStyle {
  body: string;
  accent: string;
  led: string;
  trim: number;
  size: number;
  palette: string[];
  globe: number;
}

export interface MachineEmbed {
  setStyle(s: Partial<EmbedStyle>): void;
  setTitle(t: string): void;
  /** quality 'ultra' = rendered at 2x on the high tier and downscaled (SSAA); encoderQuality = webp/jpeg quality. */
  snapshot(o: { width: number; height: number; type?: string; quality?: "ultra" | "fast" | number; encoderQuality?: number; zoomOut?: number }): Promise<Blob | null>;
  /** Resolves once the photo look is final (queued env / probe re-captures done). Older embed builds lack it. */
  whenLookReady?(): Promise<void>;
  /** look v2/v4: runtime look switch (here: the tone of the next still). */
  setLook?(look: { tone?: unknown }): unknown;
  dispose(): void;
}

export interface EmbedOpts {
  style: EmbedStyle;
  title: string;
  prizes: unknown[];
  assetBase: string;
  quality: "high" | "low" | "auto";
  environment: "studio" | "arcade";
  interactive: false;
  muted: true;
  signal?: AbortSignal;
  seed?: number;
  /** look v2: { bg, pedestal, frame } (vendor/photo/look.js); stills pass the production 'hero' look. */
  look?: { bg?: string; pedestal?: string; frame?: string; bgColor?: string | null; gv?: 1 | 2; finish?: string; tone?: unknown };
}

type Factory = (el: HTMLElement, o: EmbedOpts) => Promise<MachineEmbed>;

/** Client-only: the embeds touch window/document at import time. */
export async function loadEmbedFactory(kind: 0 | 1): Promise<Factory> {
  if (kind === 1) {
    const m = (await import("@/vendor/claw/embed.js")) as unknown as { createClawMachine: Factory };
    return m.createClawMachine;
  }
  const m = (await import("@/vendor/gacha/embed.js")) as unknown as { createGachaMachine: Factory };
  return m.createGachaMachine;
}

export const ASSET_BASE: Record<0 | 1, string> = { 0: "/machines/gacha/", 1: "/machines/claw/" };
