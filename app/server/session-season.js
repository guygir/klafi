import { prestigeOf } from "../public/ranks.js";
import { currentSeasonId } from "../public/seasons.js";

/** Above any named rank. */
const FULL_LADDER = 99;

/** A session with no season field predates seasons: it played season 1. */
export function sessionSeason(session) {
  return Math.max(1, Math.round(Number(session?.season) || 1));
}

/** Rank held in a season. A rank from an older season the session has not rolled out of yet does not carry over. */
export function seasonRankLevel(highestRank, season, seasonId) {
  const rank = Math.max(1, Math.round(Number(highestRank) || 1));
  return Math.max(1, Math.round(Number(season) || 1)) >= seasonId ? rank : 1;
}

export function seasonHighestRank(session, seasonId) {
  return seasonRankLevel(session?.highestRank, session?.season, seasonId);
}

export function seasonHistoryOf(session) {
  return (Array.isArray(session?.seasonHistory) ? session.seasonHistory : [])
    .filter((entry) => entry && Number.isInteger(Number(entry.season)))
    .map((entry) => ({
      season: Number(entry.season),
      level: Math.max(1, Math.round(Number(entry.level) || 1)),
      endedAt: entry.endedAt || null,
    }));
}

/** Best level ever held: a prestige means the whole ladder was climbed. Avatars and rank badges read this. */
export function bestLevelEver(session, liveLevel = 1) {
  if (prestigeOf(session).count) return FULL_LADDER;
  return seasonHistoryOf(session).reduce(
    (best, entry) => Math.max(best, entry.level),
    Math.max(1, liveLevel || 1, session?.highestRank || 1),
  );
}

/** Start over by choice: level and its rewards restart, the prestige count goes up. Cards and stamps are untouched. */
export function startPrestige(session, nowMs = Date.now()) {
  session.prestige = { count: prestigeOf(session).count + 1, cards: [], at: new Date(nowMs).toISOString() };
  session.highestRank = 1;
  session.claimedRankRewards = [];
}

/**
 * Level restarts only by prestige: this only brings a session last seen before December 2026 into the
 * current group (see public/seasons.js), which has no successor.
 * Moves a session into the given season: the old season's level is archived, and level and
 * claimed level rewards restart. Pending rewards stay claimable. Cards and stamps are untouched.
 * Returns true when it changed the session.
 */
export function rollSessionSeason(session, seasonId = currentSeasonId(), nowMs = Date.now()) {
  if (!session) return false;
  const from = sessionSeason(session);
  if (from >= seasonId) return false;
  const level = Math.max(1, Math.round(Number(session.highestRank) || 1));
  const history = seasonHistoryOf(session).filter((entry) => entry.season !== from);
  if (level > 1) history.push({ season: from, level, endedAt: new Date(nowMs).toISOString() });
  session.seasonHistory = history.sort((a, b) => a.season - b.season);
  session.highestRank = 1;
  session.claimedRankRewards = [];
  session.season = seasonId;
  return true;
}
