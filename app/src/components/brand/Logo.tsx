import {
  LOCKUP_BASE,
  LOCKUP_LID_WORD,
  LOCKUP_VIEWBOX,
  SMALL_BALL_BASE,
  SMALL_BALL_LID,
  SYMBOL_BASE,
  SYMBOL_LID,
  WORDMARK,
} from "./logoPaths";

/**
 * L12 Gacha Ball logo (design/logo). Colours are the exact brand values (Capsule Pink #FF3B8D, Shell Cream #FFF1DE),
 * never glow or recolour. Under forced colours every fill becomes LinkText (see `.lk-*` in globals.css).
 */

/** Full-colour header lockup. `height` = ball diameter in px (header 30, ball >= 20). */
export function LogoLockup({ height = 30, className = "", title = "lootcade" }: { height?: number; className?: string; title?: string }) {
  return (
    <svg viewBox={LOCKUP_VIEWBOX} width={(height * 973.39) / 148} height={height} className={`block ${className}`} role="img" aria-label={title}>
      <path className="lk-b" d={LOCKUP_BASE} />
      <path className="lk-l" d={LOCKUP_LID_WORD} />
    </svg>
  );
}

/** One-colour lockup with the small-cut ball, for the footer (ball 24 px, fill = currentColor). */
export function LogoMono({ height = 24, className = "", title = "lootcade" }: { height?: number; className?: string; title?: string }) {
  return (
    <svg viewBox={LOCKUP_VIEWBOX} width={(height * 973.39) / 148} height={height} className={`block ${className}`} role="img" aria-label={title}>
      <g transform="translate(-192 -45) scale(1.48)">
        <path className="lk-m" d={SMALL_BALL_BASE} />
        <path className="lk-m" d={SMALL_BALL_LID} />
      </g>
      <path className="lk-m" d={WORDMARK} />
    </svg>
  );
}

/** The ball alone (symbol.svg), for >= 32 px: empty states, avatars for the brand, the pull-flow capsule. */
export function LogoSymbol({ size = 48, className = "", title }: { size?: number; className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={`block ${className}`}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path className="lk-b" d={SYMBOL_BASE} />
      <path className="lk-l" d={SYMBOL_LID} />
    </svg>
  );
}
