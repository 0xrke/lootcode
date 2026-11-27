import { CRITTER_SYMBOL, findCritter } from "@/lib/critters";

/** Metaplex off-chain JSON for the "Capsule Critters" devnet test NFTs. */
export async function GET(req: Request, ctx: RouteContext<"/api/nft/[id]">) {
  const { id } = await ctx.params;
  const critter = findCritter(id);
  if (!critter) return Response.json({ error: "unknown critter" }, { status: 404 });
  const origin = new URL(req.url).origin;
  const image = `${origin}/critters/${critter.id}.webp`;
  return Response.json(
    {
      name: critter.name,
      symbol: CRITTER_SYMBOL,
      description: "Capsule Critters: Lootcade devnet test NFT. No value.",
      image,
      attributes: [{ trait_type: "rarity", value: critter.rarity }],
      properties: { files: [{ uri: image, type: "image/webp" }], category: "image" },
    },
    { headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=3600" } },
  );
}
