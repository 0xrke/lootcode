import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "lootcade",
    short_name: "lootcade",
    description: "Provably fair gacha & claw machines on Solana devnet.",
    start_url: "/",
    display: "standalone",
    background_color: "#0C0914",
    theme_color: "#0C0914",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
