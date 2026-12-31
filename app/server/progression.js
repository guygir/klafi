/**
 * Different cards each climb costs, from level 1 up. Fitted to packs of three: a player who opens every
 * pack reaches ראש הממשלה (level 15, 150 cards) in about 18 days. Levels past the table cost its last step.
 */
const CLIMB_COSTS = Object.freeze([5, 10, 11, 12, 12, 11, 11, 11, 11, 11, 11, 11, 11, 12]);

export function climbCost(fromLevel) {
  const from = Math.max(1, Math.round(Number(fromLevel) || 1));
  return CLIMB_COSTS[Math.min(from, CLIMB_COSTS.length) - 1];
}

/** Hand-set totals that replace the table for a given level (1-based). None by default. */
export const DEFAULT_THRESHOLD_OVERRIDES = Object.freeze({});

export function normalizeThresholdOverrides(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_THRESHOLD_OVERRIDES;
  const result = {};
  for (const [level, need] of Object.entries(value)) {
    const lvl = Math.round(Number(level));
    const n = Math.round(Number(need));
    if (Number.isInteger(lvl) && lvl >= 2 && lvl <= 24 && Number.isInteger(n) && n >= 1 && n <= 10000) result[lvl] = n;
  }
  return Object.freeze(result);
}

export function levelThresholds(_eligibleCount, totalLevels, overrides = DEFAULT_THRESHOLD_OVERRIDES) {
  const levels = Math.max(2, Math.round(Number(totalLevels) || 2));
  const fixed = normalizeThresholdOverrides(overrides);
  let needed = 0;
  return Array.from({ length: levels }, (_, index) => {
    if (index === 0) return 0;
    const formula = needed + climbCost(index);
    const override = fixed[index + 1];
    // An override can move a level up or down, but never at or below the level before it.
    needed = override !== undefined ? Math.max(needed + 1, override) : formula;
    return needed;
  });
}

/** Trading opens for good at this level, and an invited friend who gets here earns the inviter a pack. */
export const UNLOCK_LEVEL = 4;

/** Different cards that reach a level (level 4: 26). */
export function cardsForLevel(level, overrides = DEFAULT_THRESHOLD_OVERRIDES) {
  const at = Math.max(1, Math.round(Number(level) || 1));
  return levelThresholds(0, Math.max(2, at), overrides)[at - 1];
}

export function rankAt(uniqueCount, totalLevels = 15, overrides = DEFAULT_THRESHOLD_OVERRIDES) {
  const owned = Math.max(0, Math.round(Number(uniqueCount) || 0));
  return levelThresholds(owned, totalLevels, overrides).reduce((rank, need, index) => (
    owned >= need ? index + 1 : rank
  ), 1);
}
