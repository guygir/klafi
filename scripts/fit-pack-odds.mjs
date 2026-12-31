/**
 * Pack odds as a "triangle", for the sets in rotation on a date.
 * Chance of one specific card per opened card, newest set first:
 *   Common falls by x per set, then a gap of 3x, Uncommon by 2x/3, a gap of 2x, Rare by x/3.
 * The card counts and the 100% total fix everything except x. Small x: flatter, more Rares.
 *
 *   node scripts/fit-pack-odds.mjs 2027-01-01 0.045   (no x: compares a few)
 *
 * It prints the slot odds (app/server/idle-config.js) and the set weights (app/data/studio-content.json)
 * that come closest. Each set has one weight for all its rarities, so expect a few percent of error.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { rotationSetIds } from "../app/public/seasons.js";

export const TIERS = Object.freeze(["Common", "Uncommon", "Rare"]);
const STEP = { Common: 1, Uncommon: 2 / 3, Rare: 1 / 3 };
const GAP_ABOVE = { Common: 0, Uncommon: 3, Rare: 2 };

/** counts: { Common: [newest..oldest], Uncommon, Rare }. Returns the wanted percent per card in the same shape. */
export function triangleTargets(counts, x) {
  const drops = {};
  let drop = 0;
  for (const tier of TIERS) {
    drop += GAP_ABOVE[tier] * x;
    drops[tier] = counts[tier].map((_, i) => drop + i * STEP[tier] * x);
    drop = drops[tier].at(-1);
  }
  const each = (fn) => TIERS.reduce((sum, tier) => sum + counts[tier].reduce((all, n, i) => all + fn(tier, n, i), 0), 0);
  const top = (100 + each((tier, n, i) => n * drops[tier][i])) / each((tier, n) => n);
  return Object.fromEntries(TIERS.map((tier) => [tier, drops[tier].map((d) => top - d)]));
}

/** Card 1 is always Common, card 2 Common/Uncommon, card 3 Uncommon/Rare. */
export function fitPack(counts, x) {
  const targets = triangleTargets(counts, x);
  const share = (tier) => counts[tier].reduce((sum, n, i) => sum + n * targets[tier][i], 0);
  const common2 = Math.round(share("Common") * 3 - 100);
  const rare3 = Math.round(share("Rare") * 3);
  const slots = [
    { Common: 100, Uncommon: 0, Rare: 0 },
    { Common: common2, Uncommon: 100 - common2, Rare: 0 },
    { Common: 0, Uncommon: 100 - rare3, Rare: rare3 },
  ];
  const tierShare = Object.fromEntries(TIERS.map((tier) => [tier, slots.reduce((sum, slot) => sum + slot[tier], 0) / 3]));
  const raw = counts.Common.map((_, i) => {
    let logs = 0;
    let mass = 0;
    for (const tier of TIERS) {
      const wanted = counts[tier][i] * targets[tier][i];
      if (!wanted) continue;
      logs += wanted * Math.log(wanted / tierShare[tier]);
      mass += wanted;
    }
    return Math.exp(logs / mass);
  });
  const total = raw.reduce((sum, value) => sum + value, 0);
  const weights = raw.map((value) => Math.round((value / total) * 1000));
  const sum = weights.reduce((all, value) => all + value, 0);
  const actual = Object.fromEntries(TIERS.map((tier) => [tier, counts[tier].map((n, i) => (n ? (tierShare[tier] * weights[i]) / sum / n : 0))]));
  return { targets, slots, weights, actual };
}

export function countsBySet(cards, setIds) {
  return Object.fromEntries(TIERS.map((tier) => [tier, setIds.map((id) => cards.filter((card) => card.releaseSetId === id && card.rarity === tier).length)]));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [date, xArg] = process.argv.slice(2);
  const at = Date.parse(date ? `${date}T12:00:00+02:00` : new Date().toISOString());
  if (!Number.isFinite(at)) throw new Error("Usage: node scripts/fit-pack-odds.mjs YYYY-MM-DD [x]");
  const setIds = [...rotationSetIds(at)].sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  const { cards } = JSON.parse(await readFile(new URL("../app/public/catalog.json", import.meta.url), "utf8"));
  const counts = countsBySet(cards, setIds);
  console.log("cards", setIds.map((id, i) => `${id}: ${TIERS.map((tier) => counts[tier][i]).join("/")}`).join("  "));
  for (const x of xArg ? [Number(xArg)] : [0.04, 0.045, 0.05, 0.06]) {
    const { targets, slots, weights, actual } = fitPack(counts, x);
    console.log(`\nx = ${x}  slots ${slots.map((slot) => TIERS.map((tier) => slot[tier]).join("/")).join("  ")}  Rares a day ${(slots[2].Rare * 0.04).toFixed(1)}`);
    console.log("  weights", setIds.map((id, i) => `${id}: ${weights[i]}`).join("  "));
    for (const tier of TIERS) console.log(`  ${tier.padEnd(8)}`, targets[tier].map((want, i) => `${actual[tier][i].toFixed(3)} (${want.toFixed(3)})`).join("  "));
  }
}
