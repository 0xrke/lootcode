import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Fully client-side app: keep the classic navigation model (no <Activity>-hidden routes with live WebGL canvases).
  cacheComponents: false,
  // The SDK ships TypeScript sources (workspace package).
  transpilePackages: ["@lootcade/sdk"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    resolveAlias: {
      // @anchor-lang/core dist/browser/index.js contains `require("fs")` (NodeWallet.local).
      fs: { browser: "./src/lib/shims/empty.ts" },
      // Turbopack's implicit `Buffer` global is Next's compiled buffer@5, which lacks the BigInt methods
      // (writeBigUInt64LE…). The SDK no longer needs them (manual little-endian writer in sdk/src/pda.ts);
      // this alias to buffer@6 is kept only as a safety net for third-party libs.
      "next/dist/compiled/buffer": { browser: "buffer/" },
    },
  },
  // Only used with `next build --webpack` / `next dev --webpack`.
  webpack: (config, { isServer }) => {
    if (!isServer) config.resolve.fallback = { ...config.resolve.fallback, fs: false };
    return config;
  },
};

export default nextConfig;
