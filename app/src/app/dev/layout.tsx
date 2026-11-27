import { notFound } from "next/navigation";
import type { ReactNode } from "react";

/**
 * /dev/* holds internal tools: look labs, the machine playground, and the thumbnail renderer that
 * scripts/gen-thumbs.mjs drives against the local dev server.
 * Production builds return 404 for all of them, unless the build sets NEXT_PUBLIC_DEV_PAGES=1.
 */
export default function DevLayout({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_DEV_PAGES !== "1") notFound();
  return children;
}
