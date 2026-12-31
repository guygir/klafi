import { isSetInRotation } from "../public/seasons.js";

export const SPECIFIC_CARD_ODDS = Object.freeze({
  Rare: 1,
  Uncommon: 1.5,
  Common: 2,
});

/** Season 2 on: a specific Rare is x, a specific Uncommon 2x, a specific Common 4x. */
export const SEASON_2_CARD_ODDS = Object.freeze({
  Rare: 1,
  Uncommon: 2,
  Common: 4,
});

export function rarityWeightsForCounts(counts = {}, ratio = SPECIFIC_CARD_ODDS) {
  const nC = Math.max(0, Number(counts.Common) || 0);
  const nU = Math.max(0, Number(counts.Uncommon) || 0);
  const nR = Math.max(0, Number(counts.Rare) || 0);
  const denom = ratio.Common * nC + ratio.Uncommon * nU + ratio.Rare * nR;
  if (denom <= 0) return { Common: 70, Uncommon: 25, Rare: 5 };
  return {
    Common: Math.round((100 * ratio.Common * nC) / denom),
    Uncommon: Math.round((100 * ratio.Uncommon * nU) / denom),
    Rare: Math.round((100 * ratio.Rare * nR) / denom),
  };
}

export const DEFAULT_RARITIES = Object.freeze(rarityWeightsForCounts({ Common: 8, Uncommon: 4, Rare: 2 }));

export const DEFAULT_PACK_SETS = Object.freeze([
  { id: "party-leaders", weight: 10, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 8, Uncommon: 4, Rare: 2 }) },
  { id: "party-slot-2", weight: 20, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 7, Uncommon: 4, Rare: 2 }) },
  { id: "decisions", weight: 0, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 4, Uncommon: 3, Rare: 2 }) },
  { id: "records", weight: 0, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 2, Uncommon: 2, Rare: 1 }) },
  { id: "set-5", weight: 30, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 12, Uncommon: 7, Rare: 4 }) },
  { id: "set-6", weight: 0, includeEventCards: false, rarities: { Common: 70, Uncommon: 22, Rare: 8 } },
  { id: "set-7", weight: 0, includeEventCards: false, rarities: { Common: 70, Uncommon: 22, Rare: 8 } },
  { id: "set-8", weight: 0, includeEventCards: false, rarities: { Common: 70, Uncommon: 22, Rare: 8 } },
  { id: "set-9", weight: 0, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 17, Uncommon: 12, Rare: 8 }, SEASON_2_CARD_ODDS) },
  { id: "set-10", weight: 0, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 15, Uncommon: 11, Rare: 7 }, SEASON_2_CARD_ODDS) },
  { id: "set-11", weight: 0, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 26, Uncommon: 19, Rare: 12 }, SEASON_2_CARD_ODDS) },
  { id: "set-12", weight: 0, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 15, Uncommon: 11, Rare: 7 }, SEASON_2_CARD_ODDS) },
  { id: "set-13", weight: 0, includeEventCards: false, rarities: rarityWeightsForCounts({ Common: 22, Uncommon: 16, Rare: 11 }, SEASON_2_CARD_ODDS) },
]);

const RARITY_TIERS = Object.freeze(["Common", "Uncommon", "Rare"]);

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function rarityBucket(card) {
  const rarity = String(card?.rarity || "");
  if (rarity.startsWith("Rare")) return "Rare";
  if (rarity.startsWith("Uncommon")) return "Uncommon";
  if (rarity.startsWith("Common")) return "Common";
  return null;
}

export function normalizeRarities(value = {}, fallback = DEFAULT_RARITIES) {
  return {
    Common: clampInt(value.Common, 0, 1000, fallback.Common),
    Uncommon: clampInt(value.Uncommon, 0, 1000, fallback.Uncommon),
    Rare: clampInt(value.Rare, 0, 1000, fallback.Rare),
  };
}

function validRarities(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return RARITY_TIERS.every((tier) =>
    value[tier] === undefined
    || (Number.isInteger(value[tier]) && value[tier] >= 0 && value[tier] <= 1000));
}

export function normalizePackConfig(value = {}) {
  const incomingList = Array.isArray(value.sets) ? value.sets : [];
  const incoming = new Map(incomingList.map((set) => [set.id, set]));
  const defaultIds = new Set(DEFAULT_PACK_SETS.map((set) => set.id));
  const baseSets = DEFAULT_PACK_SETS.map((defaults) => {
    const patch = incoming.get(defaults.id) || {};
    return {
      id: defaults.id,
      weight: clampInt(patch.weight, 0, 1000, defaults.weight),
      includeEventCards: patch.includeEventCards === undefined
        ? defaults.includeEventCards
        : Boolean(patch.includeEventCards),
      rarities: normalizeRarities(patch.rarities, defaults.rarities),
    };
  });
  const dynamicSets = incomingList
    .filter((set) => set && typeof set.id === "string" && set.id && !defaultIds.has(set.id))
    .map((set) => ({
      id: set.id,
      weight: clampInt(set.weight, 0, 1000, 30),
      includeEventCards: Boolean(set.includeEventCards),
      rarities: normalizeRarities(set.rarities, DEFAULT_RARITIES),
    }));
  return {
    pityAfter: clampInt(value.pityAfter, 1, 20, 4),
    sets: [...baseSets, ...dynamicSets],
  };
}

export function validPackConfig(value) {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (value.pityAfter !== undefined) {
    const n = Number(value.pityAfter);
    if (!Number.isInteger(n) || n < 1 || n > 20) return false;
  }
  if (value.sets === undefined) return true;
  if (!Array.isArray(value.sets) || value.sets.length > 60) return false;
  return value.sets.every((item) =>
    item
    && typeof item === "object"
    && typeof item.id === "string"
    && item.id.length > 0
    && item.id.length <= 80
    && (item.weight === undefined || (Number.isInteger(item.weight) && item.weight >= 0 && item.weight <= 1000))
    && (item.includeEventCards === undefined || typeof item.includeEventCards === "boolean")
    && (item.rarities === undefined || validRarities(item.rarities)));
}

export function mergePackConfig(current, patch) {
  const base = normalizePackConfig(current);
  if (!patch || typeof patch !== "object") return base;
  const incomingList = Array.isArray(patch.sets) ? patch.sets : [];
  const incoming = new Map(incomingList.map((set) => [set.id, set]));
  const baseIds = new Set(base.sets.map((set) => set.id));
  const mergedBase = base.sets.map((set) => ({ ...set, ...(incoming.get(set.id) || {}) }));
  const added = incomingList.filter((set) => set?.id && !baseIds.has(set.id));
  return normalizePackConfig({
    pityAfter: patch.pityAfter ?? base.pityAfter,
    sets: [...mergedBase, ...added],
  });
}

export function setUnlockAt(release) {
  return release?.runtimeAvailableFrom || release?.plannedPublishAt || null;
}

export function isPackSetOpen(packSet, release, currentMs) {
  if (!packSet || packSet.weight <= 0) return false;
  // Packs only pull the sets in rotation. A finished set never drops again.
  if (!isSetInRotation(packSet.id, currentMs)) return false;
  if (release?.runtimeState === "held") return false;
  const unlock = setUnlockAt(release);
  if (unlock && Date.parse(unlock) > currentMs) return false;
  return true;
}

export function packCardAllowed(card, packSet) {
  if (!packSet || !rarityBucket(card)) return false;
  if (card.eventOnly && !packSet.includeEventCards) return false;
  if (card.packEligible === false && !packSet.includeEventCards) return false;
  return true;
}

export function effectiveRarities(rarities, presentCounts) {
  const entries = RARITY_TIERS
    .filter((tier) => (presentCounts[tier] || 0) > 0)
    .map((tier) => [tier, rarities[tier] || 0]);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  const even = entries.length > 0 && total === 0;
  const result = { Common: 0, Uncommon: 0, Rare: 0 };
  for (const [tier, weight] of entries) {
    const share = even ? 1 : weight;
    const denom = even ? entries.length : total;
    result[tier] = Math.round((share / denom) * 1000) / 10;
  }
  return result;
}

export function resolvePackTable({
  pack,
  releaseSets = [],
  cards = [],
  now = Date.now(),
} = {}) {
  const config = normalizePackConfig(pack);
  const releases = new Map(releaseSets.map((set) => [set.id, set]));
  const open = config.sets.filter((set) => isPackSetOpen(set, releases.get(set.id), now));
  const total = open.reduce((sum, set) => sum + set.weight, 0);
  return {
    asOf: new Date(now).toISOString(),
    pityAfter: config.pityAfter,
    sets: open.map((set) => {
      const pool = cards.filter((card) => card.releaseSetId === set.id && packCardAllowed(card, set));
      const present = {
        Common: pool.filter((card) => rarityBucket(card) === "Common").length,
        Uncommon: pool.filter((card) => rarityBucket(card) === "Uncommon").length,
        Rare: pool.filter((card) => rarityBucket(card) === "Rare").length,
      };
      return {
        id: set.id,
        weight: set.weight,
        percent: total ? Math.round((set.weight / total) * 1000) / 10 : 0,
        rarities: set.rarities,
        effectiveRarities: effectiveRarities(set.rarities, present),
        availableFrom: setUnlockAt(releases.get(set.id)),
        cardCount: pool.length,
      };
    }),
  };
}

export function cardPullOdds({
  pack,
  releaseSets = [],
  cards = [],
  now = Date.now(),
} = {}) {
  const table = resolvePackTable({ pack, releaseSets, cards, now });
  const config = normalizePackConfig(pack);
  const packById = new Map(config.sets.map((set) => [set.id, set]));
  const openById = new Map(table.sets.map((set) => [set.id, set]));
  return cards.flatMap((card) => {
    const open = openById.get(card.releaseSetId);
    const packSet = packById.get(card.releaseSetId);
    const tier = rarityBucket(card);
    if (!open || !packSet || !tier || !packCardAllowed(card, packSet)) return [];
    const siblings = cards.filter((candidate) =>
      candidate.releaseSetId === card.releaseSetId
      && rarityBucket(candidate) === tier
      && packCardAllowed(candidate, packSet)).length;
    const probability = (open.percent / 100) * ((open.effectiveRarities[tier] || 0) / 100) / Math.max(1, siblings);
    return [{
      id: card.id,
      releaseSetId: card.releaseSetId,
      rarity: tier,
      probability,
      expectedPulls: probability ? Math.round(10 / probability) / 10 : Infinity,
    }];
  }).sort((left, right) => right.probability - left.probability);
}

export function rarityOrderReport(odds = []) {
  const byTier = { Common: [], Uncommon: [], Rare: [] };
  for (const row of odds) {
    if (byTier[row.rarity]) byTier[row.rarity].push(row);
  }
  const minCommon = byTier.Common.length ? Math.min(...byTier.Common.map((row) => row.probability)) : null;
  const maxUncommon = byTier.Uncommon.length ? Math.max(...byTier.Uncommon.map((row) => row.probability)) : null;
  const maxRare = byTier.Rare.length ? Math.max(...byTier.Rare.map((row) => row.probability)) : null;
  const commonBeatsUncommon = minCommon === null || maxUncommon === null || minCommon > maxUncommon;
  const uncommonBeatsRare = (maxUncommon === null || maxRare === null)
    ? (minCommon === null || maxRare === null || minCommon > maxRare)
    : maxUncommon > maxRare;
  return {
    holds: commonBeatsUncommon && uncommonBeatsRare,
    minCommon,
    maxUncommon,
    maxRare,
    hardestCommon: minCommon ? Math.round(10 / minCommon) / 10 : null,
    easiestUncommon: maxUncommon ? Math.round(10 / maxUncommon) / 10 : null,
    easiestRare: maxRare ? Math.round(10 / maxRare) / 10 : null,
  };
}
