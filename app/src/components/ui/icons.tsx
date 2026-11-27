import type { SVGProps } from "react";

/**
 * 24-unit stroke icon set (design: `.ic` / `.i`): fill none, stroke currentColor 1.9, round caps/joins.
 * Default size 20 px; pass className="h-[18px] w-[18px]" etc. to resize. Decorative by default (aria-hidden).
 */
const PATHS = {
  "arrow-right": ["M5 12h14", "M13 6l6 6-6 6"],
  "arrow-left": ["M19 12H5", "M11 6l-6 6 6 6"],
  "chevron-right": ["M9 6l6 6-6 6"],
  "chevron-left": ["M15 6l-6 6 6 6"],
  "chevron-down": ["M6 9l6 6 6-6"],
  wallet: ["M4 7.5C4 6.1 5.1 5 6.5 5H18v3", "M4 7.5V17c0 1.1.9 2 2 2h13c.6 0 1-.4 1-1V9c0-.6-.4-1-1-1H6.5C5.1 8 4 7.4 4 7.5z", "M16 13.5h.01"],
  external: ["M14 5h5v5", "M19 5l-8 8", "M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  copy: ["M9 9h10v10H9z", "M5 15V5h10"],
  drop: ["M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5z"],
  swap: ["M7 7h12l-3-3", "M17 17H5l3 3"],
  logout: ["M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3", "M10 8l-4 4 4 4", "M6 12h10"],
  menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  "shield-check": ["M12 3.5l7 2.8v5.2c0 4.4-3 7.7-7 9-4-1.3-7-4.6-7-9V6.3z", "M8.8 12.2l2.3 2.3 4.3-4.6"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5", "M12 7.8h.01"],
  alert: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7.5v5.5", "M12 16.3h.01"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  refresh: ["M19 8a7.5 7.5 0 0 0-13.5 1.5", "M5 16a7.5 7.5 0 0 0 13.5-1.5", "M19 4v4h-4", "M5 20v-4h4"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7.5V12l3 2"],
  sparkle: ["M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z"],
  gift: ["M4 10h16v10H4z", "M3 7h18v3H3z", "M12 7v13", "M12 7c-1.5-3-5-3.5-5-1.2C7 7 9.5 7 12 7z", "M12 7c1.5-3 5-3.5 5-1.2C17 7 14.5 7 12 7z"],
  trash: ["M5 7h14", "M10 7V5h4v2", "M7 7l1 12h8l1-12"],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "h-5 w-5", ...rest }: { name: IconName } & Omit<SVGProps<SVGSVGElement>, "children">) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable={false}
      className={`shrink-0 ${className}`}
      {...rest}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
