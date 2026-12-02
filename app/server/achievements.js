/**
 * Achievements: measures, tiers (three pages), and earned-stamps that persist in the session.
 * Pure helpers; server/app.js wires them to the store. The server is authoritative: the client
 * only renders what `achievementState` / `achievementPages` return.
 */

import { IDLE_BACKLOG_CAP } from "./idle-config.js";
import { collectionStars, numberedHeldByCard } from "./stars.js";
import { heldNumberedCopies, regularInventoryOf } from "./numbered.js";
import { seasonById, seasonNameHe, seasonOfCard, seasonOfSet, startedSeasons } from "../public/seasons.js";
import { seasonHistoryOf, sessionSeason } from "./session-season.js";

export const ACHIEVEMENT_TIERS = Object.freeze(["simple", "medium", "hard"]);
/** A catalog row with this rule and no setId expands to one badge per pullable release set. */
export const SET_COMPLETE_RULE = "setComplete";
/**
 * Rules that restart every season: the season-1 row keeps its id (old stamps stay earned) and
 * counts season-1 cards; each later season adds its own row, id `${id}:s${season}`.
 */
export const PER_SEASON_RULES = Object.freeze(new Set(["unique", "stars", "rank", "rare"]));
/** Rules that read season-1 cards only (party leaders, named card lists). */
const SEASON_ONE_RULES = Object.freeze(new Set(["leaders", "leaderParties"]));
/** Default names look like «שחקן 1a2b» (see store.createSession). */
const DEFAULT_NAME = /^שחקן [0-9a-f]{4}$/i;
const DEFAULT_AVATAR = "kid-boy";

export function normalizeTier(value) {
  return ACHIEVEMENT_TIERS.includes(value) ? value : "simple";
}

/** Studio / catalog row -> stored definition. Missing tier = simple; unknown tiers fall back too. */
export function normalizeAchievementDefinition(item) {
  return {
    id: String(item.id),
    nameHe: String(item.nameHe || item.name || item.id).slice(0, 48),
    descriptionHe: String(item.descriptionHe || item.description || "").slice(0, 160),
    rule: String(item.rule),
    target: Math.max(0, Math.round(Number(item.target) || 0)),
    tier: normalizeTier(item.tier),
    ...(item.setId ? { setId: String(item.setId) } : {}),
    ...(Array.isArray(item.cardIds) && item.cardIds.length
      ? { cardIds: item.cardIds.map((id) => String(id)).filter(Boolean).slice(0, 12) }
      : {}),
    ...(item.hidden ? { hidden: true } : {}),
    ...(Number.isInteger(Number(item.season)) && Number(item.season) > 0 ? { season: Number(item.season) } : {}),
    ...(item.seasonScoped ? { seasonScoped: true } : {}),
  };
}

/**
 * Pullable release sets, from the same full card list the leaderboards use: every release set with
 * at least one pack-eligible card, in release order, titled from the Studio release sets.
 */
export function pullableSets(cards, releaseSets = []) {
  const counts = new Map();
  for (const card of cards) {
    if (!card.idleEligible || card.eventOnly || !card.releaseSetId) continue;
    counts.set(card.releaseSetId, (counts.get(card.releaseSetId) || 0) + 1);
  }
  const order = new Map(releaseSets.map((set, index) => [set.id, Number(set.order) || index + 1]));
  const names = new Map(releaseSets.map((set) => [set.id, set.nameHe || set.name || set.id]));
  return [...counts]
    .map(([id, total]) => ({ id, total, nameHe: names.get(id) || id }))
    .sort((left, right) => (order.get(left.id) ?? 999) - (order.get(right.id) ?? 999));
}

function definitionSeason(definition, cards) {
  if (definition.season) return definition.season;
  if (definition.setId) return seasonOfSet(definition.setId);
  if (SEASON_ONE_RULES.has(definition.rule)) return 1;
  if (definition.rule === "ownCards" && definition.cardIds?.length) {
    const card = cards.find(({ id }) => id === definition.cardIds[0]);
    return card ? seasonOfCard(card) : 1;
  }
  return null;
}

/**
 * Catalog as players see it: each generic set-complete row becomes one badge per pullable set of a
 * started season, and each per-season row gets one badge per started season. A badge tied to a
 * season carries `season`; the rest are global.
 */
export function expandAchievementCatalog(catalog = [], cards = [], releaseSets = [], nowMs = Date.now()) {
  const seasons = startedSeasons(nowMs).map(({ id }) => id);
  const started = new Set(seasons);
  const sets = pullableSets(cards, releaseSets).filter((set) => started.has(seasonOfSet(set.id)));
  return catalog.flatMap((definition) => {
    if (definition.rule === SET_COMPLETE_RULE && !definition.setId) {
      return sets.map((set) => ({
        ...definition,
        id: `${definition.id}:${set.id}`,
        setId: set.id,
        season: seasonOfSet(set.id),
        nameHe: `סדרת ${set.nameHe} מלאה`,
        descriptionHe: `אספו את כל ${set.total} הקלפים בסדרה «${set.nameHe}».`,
        target: set.total,
      }));
    }
    if (PER_SEASON_RULES.has(definition.rule) && !definition.season) {
      return seasons.map((season) => (season === 1
        ? { ...definition, season: 1, seasonScoped: true }
        : {
          ...definition,
          id: `${definition.id}:s${season}`,
          season,
          seasonScoped: true,
          nameHe: `${definition.nameHe || definition.name || definition.id} · ${seasonNameHe(season)}`,
        }));
    }
    const season = definitionSeason(definition, cards);
    return [season ? { ...definition, season } : definition];
  });
}

/** Level the session reached in a season: the live rank in its own season, the archive otherwise. */
export function seasonLevel(session, season) {
  if (sessionSeason(session) === season) return Math.max(1, session?.highestRank || 1);
  return seasonHistoryOf(session).find((entry) => entry.season === season)?.level || 1;
}

/** Session and card list cut down to one season, for per-season measures. */
function seasonScope(session, cards, season) {
  const otherSeason = new Set(cards.filter((card) => seasonOfCard(card) !== season).map(({ id }) => id));
  const keep = (bag = {}) => Object.fromEntries(Object.entries(bag || {}).filter(([id]) => !otherSeason.has(id)));
  return {
    session: {
      ...session,
      inventory: keep(session?.inventory),
      ...(session?.numberedByCard ? { numberedByCard: keep(session.numberedByCard) } : {}),
      highestRank: seasonLevel(session, season),
    },
    cards: cards.filter((card) => !otherSeason.has(card.id)),
  };
}

/** Measures per definition: a season-scoped badge reads its season only. Memoised per call. */
function measuresBy(session, cards, extra = {}, options = {}) {
  const cache = new Map();
  return (definition) => {
    const key = definition.seasonScoped ? definition.season || 1 : 0;
    if (!cache.has(key)) {
      const scope = key ? seasonScope(session, cards, key) : { session, cards };
      cache.set(key, achievementMeasures(scope.session, scope.cards, extra, options));
    }
    return cache.get(key);
  };
}

export function collectionStarCount(session, cards) {
  return collectionStars(session?.inventory, cards, numberedHeldByCard(session));
}

/** Best pack-open run. Still stored. Streak badges read bestVisitStreak. */
export function bestLoginStreak(session) {
  return Math.max(
    Number(session?.bestLoginStreak) || 0,
    Number(session?.loginStreak) || 0,
    Number(session?.bestVisitStreak) || 0,
    Number(session?.visitStreak) || 0,
  );
}

/** The best visit run the player ever reached (visitStreak resets; this never drops). */
export function bestVisitStreak(session) {
  return Math.max(Number(session?.bestVisitStreak) || 0, Number(session?.visitStreak) || 0);
}

export function hasCustomProfile(session) {
  const name = String(session?.displayName || "").trim();
  const customName = Boolean(name) && !DEFAULT_NAME.test(name);
  const customAvatar = Boolean(session?.avatarId) && session.avatarId !== DEFAULT_AVATAR;
  return customName || customAvatar;
}

/**
 * Everything the rules read. `extra` carries measures that need other players' data and are only
 * known where that data is loaded (league room): { league: 0|1 }.
 */
export function achievementMeasures(session, cards, extra = {}, { countNumbered = false } = {}) {
  // Numbered copies are not regular copies: badges, set progress, and duplicates count regular only.
  // countNumbered reproduces the old (buggy) count; only revocation reads it (see undeservedAchievementStamps).
  const inventory = countNumbered ? { ...(session.inventory || {}) } : regularInventoryOf(session);
  const ownedIds = new Set(Object.keys(inventory));
  const unique = ownedIds.size;
  const collectible = cards.filter((card) => card.idleEligible || card.eventOnly || ownedIds.has(card.id));
  const commons = cards.filter(({ releaseSetId }) => releaseSetId === "party-leaders");
  const ownedLeaderParties = new Set(commons.filter(({ id }) => ownedIds.has(id)).map(({ set }) => set)).size;
  const eventClaims = Object.values(session.eventClaims || {}).reduce((sum, claims) => sum + Object.keys(claims || {}).length, 0);
  const idleEligible = cards.filter((card) => card.idleEligible && !card.eventOnly);
  const ownedIdle = idleEligible.filter(({ id }) => ownedIds.has(id)).length;
  const partySets = [...new Set(collectible.filter(({ set }) => set !== "SYS").map(({ set }) => set))]
    .map((set) => {
      const ids = collectible.filter((card) => card.set === set).map(({ id }) => id);
      return { set, owned: ids.filter((id) => ownedIds.has(id)).length, total: ids.length };
    });
  const bestSet = partySets.sort((a, b) => (b.owned / b.total) - (a.owned / a.total))[0];
  return {
    unique,
    idlePulls: session.idlePullCount || session.packCount || 0,
    sources: session.eventCounts?.source_opened ?? 0,
    shares: session.eventCounts?.share_created ?? 0,
    leaders: commons.filter(({ id }) => ownedIds.has(id)).length,
    leadersTotal: commons.length || 1,
    bestSetOwned: bestSet?.owned ?? 0,
    bestSetTotal: bestSet?.total ?? 1,
    trades: session.tradeCount || 0,
    favorites: session.favorites?.length ?? 0,
    events: eventClaims,
    leaderParties: ownedLeaderParties,
    stars: collectionStarCount(session, cards),
    duplicate: Math.max(0, ...Object.values(inventory), 0),
    rank: session.highestRank || 1,
    binderHalf: ownedIdle,
    binderHalfTarget: Math.max(1, Math.ceil(idleEligible.length / 2)),
    streak: bestVisitStreak(session),
    faction: session.factionId ? 1 : 0,
    profile: hasCustomProfile(session) ? 1 : 0,
    rare: cards.filter((card) => card.rarity?.startsWith("Rare") && Number(inventory[card.id]) > 0).length,
    // Opened numbered copies only: one still waiting in the warehouse has not been revealed yet.
    numbered: heldNumberedCopies(session).length,
    warehouseFull: (session.unseenPulls?.length || 0) >= IDLE_BACKLOG_CAP ? 1 : 0,
    binderOne: Number(session.eventCounts?.binder_one_column) > 0 ? 1 : 0,
    streakPrizeSkipped: session.streakPrizeSkipped ? 1 : 0,
    recycle: Number(session.eventCounts?.card_recycled) > 0 ? 1 : 0,
    league: extra.league ? 1 : 0,
    ownedIds,
    setOwned: cards.reduce((owned, card) => {
      if (card.idleEligible && !card.eventOnly && card.releaseSetId && Number(inventory[card.id]) > 0) {
        owned[card.releaseSetId] = (owned[card.releaseSetId] || 0) + 1;
      }
      return owned;
    }, {}),
  };
}

function ruleTarget(definition, measures) {
  const dynamicTargets = {
    leaders: measures.leadersTotal,
    bestSet: measures.bestSetTotal,
    binderHalf: measures.binderHalfTarget,
  };
  return dynamicTargets[definition.rule] || Math.max(1, Number(definition.target) || 1);
}

function ruleValue(definition, measures) {
  if (definition.rule === SET_COMPLETE_RULE) return measures.setOwned?.[definition.setId] || 0;
  if (definition.rule === "ownCards") {
    const owned = measures.ownedIds;
    const ids = Array.isArray(definition.cardIds) ? definition.cardIds : [];
    if (!owned) return 0;
    return ids.filter((id) => owned.has(id)).length;
  }
  const raw = {
    bestSet: measures.bestSetOwned,
  }[definition.rule] ?? measures[definition.rule];
  return Number.isFinite(raw) ? raw : 0;
}

export function qualifies(definition, measures) {
  return ruleValue(definition, measures) >= ruleTarget(definition, measures);
}

/**
 * Rules whose measure counts copies of cards. Until numbered copies stopped counting as regular
 * copies, these could be met by a numbered copy alone. Stars are not here: a numbered copy still
 * adds stars on purpose.
 */
export const COPY_COUNT_RULES = Object.freeze(new Set([
  SET_COMPLETE_RULE, "ownCards", "unique", "duplicate", "leaders", "leaderParties", "bestSet", "binderHalf", "rare",
]));

/**
 * Stamps earned only because a numbered copy was counted as a regular copy. Earned badges are
 * otherwise permanent (a player who traded or recycled a card keeps the set badge), so a stamp is
 * undeserved only when all three hold: the badge reads copy counts, the regular-copy condition
 * fails now, and it would pass if numbered copies counted.
 */
export function undeservedAchievementStamps(session, cards, catalog = []) {
  const stamps = session?.achievementsEarned || {};
  const all = catalog.length ? catalog : FALLBACK;
  // The numbered badge used to stamp when a numbered copy reached the warehouse. Until one is opened
  // it is not earned: an unopened numbered copy is waiting and none is held.
  const waitingNumbered = !heldNumberedCopies(session).length
    && numberedWaiting(session);
  const early = waitingNumbered
    ? all.filter((definition) => stamps[definition.id] && definition.rule === "numbered").map(({ id }) => id)
    : [];
  const definitions = all
    .filter((definition) => stamps[definition.id] && COPY_COUNT_RULES.has(definition.rule));
  if (!definitions.length || !Object.keys(numberedHeldByCard(session)).length) return early;
  const regular = measuresBy(session, cards);
  const legacy = measuresBy(session, cards, {}, { countNumbered: true });
  return [...early, ...definitions
    .filter((definition) => !qualifies(definition, regular(definition)) && qualifies(definition, legacy(definition)))
    .map(({ id }) => id)];
}

function numberedWaiting(session) {
  const unseen = new Set(session?.unseenPulls || []);
  return (session?.instances || []).some((item) => Number(item?.numberedIndex) > 0 && unseen.has(item.instanceId));
}

/** Session mutator: removes undeserved stamps (see above). Returns the removed ids. */
export function revokeUndeservedAchievements(session, cards, catalog = []) {
  const revoked = undeservedAchievementStamps(session, cards, catalog);
  if (!revoked.length) return revoked;
  session.achievementsEarned = { ...(session.achievementsEarned || {}) };
  for (const id of revoked) delete session.achievementsEarned[id];
  return revoked;
}

export const ACHIEVEMENT_REWARD_BY_TIER = {
  simple: { kind: "card", rarity: "Common", stars: 1, labelHe: "פרס ★" },
  medium: { kind: "card", rarity: "Uncommon", stars: 2, labelHe: "פרס ★★" },
  hard: { kind: "card", rarity: "Rare", stars: 3, labelHe: "פרס ★★★" },
};

export function achievementRewardForTier(tier) {
  return ACHIEVEMENT_REWARD_BY_TIER[normalizeTier(tier)] || ACHIEVEMENT_REWARD_BY_TIER.simple;
}

/** An earned stamp wins over the live measure: once earned, a badge stays earned. */
export function achievementProgress(definition, measures, earnedAt = null, claimed = false) {
  const target = ruleTarget(definition, measures);
  const raw = ruleValue(definition, measures);
  const earned = Boolean(earnedAt) || raw >= target;
  const hidden = Boolean(definition.hidden);
  const secret = hidden && !earned;
  const tier = normalizeTier(definition.tier);
  return {
    id: definition.id,
    ...(definition.setId ? { setId: definition.setId } : {}),
    ...(hidden ? { hidden: true } : {}),
    ...(definition.season ? { season: definition.season, seasonNameHe: seasonById(definition.season).nameHe } : {}),
    name: secret ? "?" : (definition.nameHe || definition.name),
    description: secret ? "שחקו עוד כדי לגלות..." : (definition.descriptionHe || definition.description),
    tier,
    earned,
    earnedAt: earnedAt || null,
    reward: achievementRewardForTier(tier),
    rewardClaimed: Boolean(claimed),
    progress: earned ? target : Math.min(raw, target),
    target,
    // The numbered badge shows how many opened numbered copies the player holds (at least 1 once earned).
    ...(definition.rule === "numbered" && earned ? { count: Math.max(1, Math.round(Number(raw) || 0)) } : {}),
  };
}

const FALLBACK = [{ id: "first-rip", nameHe: "First reveal", descriptionHe: "Reveal one collected card.", rule: "idlePulls", target: 1 }];

/** Page summary in tier order. Every page is always open (no page locking). */
export function achievementPages(list) {
  return ACHIEVEMENT_TIERS
    .map((tier) => {
      const items = list.filter((badge) => normalizeTier(badge.tier) === tier);
      return { tier, total: items.length, earned: items.filter(({ earned }) => earned).length };
    })
    .filter(({ total }) => total);
}

export function achievementState(session, cards, catalog = []) {
  const measures = measuresBy(session, cards);
  // A read shows the badge as not earned right away; the next write removes the stamp itself.
  const undeserved = new Set(undeservedAchievementStamps(session, cards, catalog));
  const stamps = { ...(session.achievementsEarned || {}) };
  for (const id of undeserved) delete stamps[id];
  const claimed = new Set(session.claimedAchievementRewards || []);
  const definitions = catalog.length ? catalog : FALLBACK;
  const list = definitions.map((definition) => achievementProgress(definition, measures(definition), stamps[definition.id], claimed.has(definition.id)));
  return { achievements: list, achievementPages: achievementPages(list) };
}

/** Ids the player now qualifies for but has no stamp yet. */
export function pendingAchievementStamps(session, cards, catalog = [], extra = {}) {
  const stamps = session?.achievementsEarned || {};
  const definitions = catalog.length ? catalog : FALLBACK;
  const measures = measuresBy(session, cards, extra);
  return definitions.filter((definition) => !stamps[definition.id] && qualifies(definition, measures(definition))).map(({ id }) => id);
}

/** Session mutator: stamps earnedAt for newly qualified badges. Returns the new ids. */
export function stampAchievements(session, cards, catalog = [], nowMs = Date.now(), extra = {}) {
  const fresh = pendingAchievementStamps(session, cards, catalog, extra);
  if (!fresh.length) return fresh;
  session.achievementsEarned = { ...(session.achievementsEarned || {}) };
  const at = new Date(nowMs).toISOString();
  for (const id of fresh) session.achievementsEarned[id] = at;
  return fresh;
}

/** League measures for the viewer of a presented league (see leagues.publicLeague). */
export function leagueAchievementMeasures(presented) {
  const me = presented?.members?.find(({ current }) => current);
  return { league: me && presented.memberCount >= 2 ? 1 : 0 };
}
