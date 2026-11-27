import type { CSSProperties } from "react";

/** Relative luminance of #rrggbb (0..1). */
function lum(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

const valid = (c: string | undefined): c is string => !!c && /^#?[0-9a-f]{6}$/i.test(c.trim());

/**
 * The machine's light colour (design `--c`: stock bar fill + faint pool under the image), taken from its own style:
 * the body colour, or the LED colour when the body is too dark/grey to read on #0C0914.
 */
export function machineColor(style: { body?: string; led?: string; accent?: string } | null | undefined): string {
  const body = style?.body;
  const led = style?.led;
  if (valid(body) && lum(body) > 0.06) return body.startsWith("#") ? body : `#${body}`;
  if (valid(led)) return led.startsWith("#") ? led : `#${led}`;
  if (valid(style?.accent)) return style!.accent!;
  return "#FF4A63";
}

/** `style={machineVars(style)}` sets `--c` for ProgressBar / pools inside. */
export function machineVars(style: Parameters<typeof machineColor>[0]): CSSProperties {
  return { ["--c" as string]: machineColor(style) } as CSSProperties;
}
