import manifest from "../../../public/thumbs/manifest.json";

/**
 * Pre-rendered stills written by `scripts/gen-thumbs.mjs` (app/public/thumbs/<key>.webp + manifest.json).
 * Imported statically so a card knows synchronously (even on the first render) whether a file exists.
 */
const KEYS = new Set<string>((manifest as { keys?: string[] }).keys ?? []);

export function staticThumbUrl(key: string): string | null {
  return KEYS.has(key) ? `/thumbs/${key}.webp` : null;
}
