/** The 12 "Capsule Critters" test NFTs (images in /public/critters/<id>.webp). */
export type CritterRarity = "common" | "rare" | "epic" | "legendary";

export interface Critter {
  id: string;
  name: string;
  rarity: CritterRarity;
}

const RARITY: Record<string, CritterRarity> = {
  "star-dragon": "legendary",
  "nebula-fox": "epic",
  "thunder-axolotl": "epic",
  "astro-hamster": "rare",
  "rain-duck": "rare",
  "sushi-seal": "rare",
  "boba-panda": "rare",
};

const IDS = [
  "star-dragon",
  "nebula-fox",
  "thunder-axolotl",
  "astro-hamster",
  "rain-duck",
  "sushi-seal",
  "boba-panda",
  "acorn-hedgehog",
  "cloud-sheep",
  "mochi-cat",
  "sprout-frog",
  "toast-bunny",
];

const titleCase = (id: string) =>
  id
    .split("-")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");

export const CRITTERS: Critter[] = IDS.map((id) => ({ id, name: titleCase(id), rarity: RARITY[id] ?? "common" }));

export const RARITY_INDEX: Record<CritterRarity, 0 | 1 | 2 | 3> = { common: 0, rare: 1, epic: 2, legendary: 3 };

export function findCritter(id: string): Critter | undefined {
  return CRITTERS.find((c) => c.id === id);
}

export const CRITTER_SYMBOL = "CRIT";
