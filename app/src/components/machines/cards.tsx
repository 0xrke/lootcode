import { useId } from "react";
import type { MachineStyle } from "./types";
import { glassSpec, normalizeStyle, rng, shade, sizeFactor, trimMetal } from "./styleUtils";

interface CardProps {
  style: MachineStyle;
  className?: string;
}

export function GachaCard2D({ style: raw, className }: CardProps) {
  const s = normalizeStyle(raw);
  const id = useId().replace(/:/g, "");
  const metal = trimMetal(s).color;
  const sf = sizeFactor(s.size);
  const glass = glassSpec(s);
  const bodyH = 78 * sf;
  const bodyTop = 190 - bodyH;
  const R = 44 * (0.9 + 0.1 * sf);
  const cy = bodyTop - R + 4;
  const rand = rng(7);
  const caps: { x: number; y: number; c: string }[] = [];
  for (let i = 0; i < 60 && caps.length < 18; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * (R - 9);
    const x = 80 + Math.cos(a) * r;
    const y = cy + Math.abs(Math.sin(a)) * r * 0.9 + 6;
    if (y > cy + R - 8 || caps.some((o) => Math.hypot(o.x - x, o.y - y) < 13)) continue;
    caps.push({ x, y, c: s.palette[caps.length % s.palette.length] });
  }
  return (
    <svg viewBox="0 0 160 200" className={className} role="img" aria-label="Gacha machine">
      <defs>
        <radialGradient id={`g${id}`} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="60%" stopColor="#dff2ff" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#9fc8e8" stopOpacity="0.3" />
        </radialGradient>
        <linearGradient id={`b${id}`} x1="0" x2="1">
          <stop offset="0%" stopColor={shade(s.body, 0.15)} />
          <stop offset="100%" stopColor={shade(s.body, -0.15)} />
        </linearGradient>
      </defs>
      <ellipse cx="80" cy="194" rx="56" ry="5" fill="#000" opacity="0.15" />
      <rect x="28" y={bodyTop} width="104" height={bodyH} rx="14" fill={`url(#b${id})`} />
      <rect x="38" y={bodyTop + bodyH * 0.18} width="84" height={bodyH * 0.34} rx="6" fill={s.accent} />
      <circle cx="98" cy={bodyTop + bodyH * 0.35} r="10" fill={metal} />
      <rect x="92" y={bodyTop + bodyH * 0.35 - 2.5} width="18" height="5" rx="2" fill={shade(metal, -0.25)} />
      <rect x="50" y={bodyTop + bodyH * 0.25} width="9" height="14" rx="2" fill={metal} />
      <rect x="64" y={bodyTop + bodyH * 0.64} width="32" height="20" rx="4" fill="#15151c" />
      <path d={`M${80 - R * 0.75} ${bodyTop + 2} L${80 + R * 0.75} ${bodyTop + 2} L${80 + R * 0.7} ${bodyTop - 6} L${80 - R * 0.7} ${bodyTop - 6} Z`} fill={metal} />
      {Array.from({ length: 7 }, (_, i) => (
        <circle key={i} cx={36 + i * 14.6} cy={bodyTop + 6} r="2.2" fill={s.led} />
      ))}
      <circle cx="80" cy={cy} r={R} fill="#f4f9ff" />
      {caps.map((c, i) => (
        <g key={i}>
          <circle cx={c.x} cy={c.y} r="6.5" fill={c.c} />
          <path d={`M${c.x - 6.5} ${c.y} A6.5 6.5 0 0 1 ${c.x + 6.5} ${c.y} Z`} fill="#fff" opacity="0.75" />
        </g>
      ))}
      <circle cx="80" cy={cy} r={R} fill={glass.color} opacity={Math.min(0.5, glass.opacity * 1.4)} />
      <circle cx="80" cy={cy} r={R} fill={`url(#g${id})`} stroke={shade(metal, -0.1)} strokeWidth="1.5" />
      <rect x={80 - R * 0.3} y={cy - R - 5} width={R * 0.6} height="8" rx="3" fill={metal} />
      <path d={`M${80 - R * 0.26} ${cy - R - 5} A${R * 0.26} ${R * 0.22} 0 0 1 ${80 + R * 0.26} ${cy - R - 5} Z`} fill={s.accent} />
    </svg>
  );
}

export function ClawCard2D({ style: raw, className }: CardProps) {
  const s = normalizeStyle(raw);
  const metal = trimMetal(s).color;
  const sf = sizeFactor(s.size);
  const glass = glassSpec(s);
  const baseH = 62 * sf;
  const baseTop = 190 - baseH;
  const glassH = 80;
  const glassTop = baseTop - glassH;
  const rand = rng(11);
  const balls: { x: number; y: number; c: string }[] = [];
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < 7; i++) {
      const x = 34 + i * 12 + (row ? 6 : 0) + rand() * 2;
      if (x > 100 || (row && rand() < 0.3)) continue;
      balls.push({ x, y: baseTop - 7 - row * 10, c: s.palette[Math.floor(rand() * s.palette.length)] });
    }
  const clawX = 70;
  const clawY = glassTop + 34;
  return (
    <svg viewBox="0 0 160 200" className={className} role="img" aria-label="Claw machine">
      <ellipse cx="80" cy="194" rx="58" ry="5" fill="#000" opacity="0.15" />
      <rect x="26" y={baseTop} width="108" height={baseH} rx="8" fill={s.body} />
      <rect x="34" y={baseTop + 6} width="56" height="10" rx="3" fill={s.accent} />
      <circle cx="46" cy={baseTop + 4} r="4" fill="#e33" />
      <rect x="102" y={baseTop + baseH * 0.35} width="24" height="20" rx="3" fill="#15151c" />
      <rect x="28" y={glassTop} width="104" height={glassH} fill="#eef6ff" />
      <rect x="28" y={glassTop} width="104" height={glassH} fill={glass.color} opacity={Math.min(0.6, glass.opacity * 1.6)} />
      <rect x="28" y={glassTop} width="104" height={glassH} fill="none" stroke={metal} strokeWidth="3" />
      <rect x="104" y={baseTop - 22} width="26" height="22" fill="#cfe9ff" opacity="0.5" stroke={metal} strokeWidth="1.2" />
      {balls.map((b, i) => (
        <circle key={i} cx={b.x} cy={b.y} r="6" fill={b.c} />
      ))}
      <line x1="30" y1={glassTop + 6} x2="130" y2={glassTop + 6} stroke={metal} strokeWidth="2" />
      <rect x={clawX - 6} y={glassTop + 3} width="12" height="7" rx="2" fill={shade(s.accent, -0.2)} />
      <line x1={clawX} y1={glassTop + 10} x2={clawX} y2={clawY} stroke="#333" strokeWidth="1.2" />
      <circle cx={clawX} cy={clawY} r="4.5" fill={s.accent} stroke={metal} strokeWidth="1.5" />
      <path
        d={`M${clawX - 3} ${clawY + 2} L${clawX - 10} ${clawY + 14} L${clawX - 5} ${clawY + 20} M${clawX + 3} ${clawY + 2} L${clawX + 10} ${clawY + 14} L${clawX + 5} ${clawY + 20} M${clawX} ${clawY + 4} L${clawX} ${clawY + 18}`}
        stroke={metal}
        strokeWidth="2.5"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="24" y={glassTop - 28} width="112" height="28" rx="8" fill={s.accent} />
      <rect x="44" y={glassTop - 22} width="72" height="16" rx="4" fill={s.body} />
      {Array.from({ length: 9 }, (_, i) => (
        <circle key={i} cx={32 + i * 12} cy={glassTop - 3} r="2" fill={s.led} />
      ))}
    </svg>
  );
}
