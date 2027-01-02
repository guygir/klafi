import { collectionStarCount } from "./visible-sets.js";
import { cardsForLevel, levelThresholds, UNLOCK_LEVEL } from "./progression.js";
import { IDLE_BACKLOG_CAP, IDLE_INTERVAL_MS, IDLE_PACK_SIZE, IDLE_STARTER_READY } from "./idle-config.js";
import { publicTradeNotices } from "./trade-notices.js";
import { publicStreakCalendar } from "./streak-calendar.js";
import { referralLevelGate } from "./referral.js";
import { heldNumberedCopies, jerusalemDay, progressionUnique, regularInventory } from "./numbered.js";
import { prestigeOf, rankNameAt } from "../public/ranks.js";
import { climbProgress } from "./prestige.js";
import { currentSeasonId, publicSeasons } from "../public/seasons.js";
import { bestLevelEver, seasonHighestRank, seasonHistoryOf } from "./session-season.js";

export function slimPublicState(session, shell, now = Date.now(), { electionPreview = false } = {}) {
  const season = currentSeasonId(now);
  const idleIds = new Set(shell.seasonIdleCardIds?.[season] || shell.idleCardIds || []);
  const inventory = session.inventory || {};
  // Numbered copies are not regular copies (level progress, unique counts).
  const regular = regularInventory(inventory, session.numberedByCard || {});
  const unique = progressionUnique(inventory, session.numberedByCard || {}, (id) => idleIds.has(id));
  const ranks = shell.gameConfig?.progression?.rankNames || ["אזרח סקרן"];
  const totalLevels = Math.max(2, ranks.length);
  const overrides = shell.gameConfig?.progression?.thresholdOverrides;
  const idleTotal = idleIds.size || shell.totals?.idleEligible || 1;
  const earned = Math.min(totalLevels, seasonHighestRank(session, season));
  const thresholds = levelThresholds(idleTotal, totalLevels, overrides);
  const climbed = climbProgress(session, inventory, session.numberedByCard || {}, (id) => idleIds.has(id));
  const computedLevel = thresholds.reduce((result, threshold, index) => climbed >= threshold ? index + 1 : result, 1);
  const level = Math.max(computedLevel, earned);
  const avatarLevel = bestLevelEver(session, level);
  const start = thresholds[level - 1] ?? 0;
  const target = level < totalLevels ? thresholds[level] : thresholds[totalLevels - 1];
  const avatars = (shell.gameConfig?.avatars || []).map((avatar) => ({
    ...avatar,
    unlocked: avatarLevel >= (avatar.unlockLevel || 1),
    selected: session.avatarId === avatar.id,
  }));
  return {
    displayName: session.displayName,
    createdAt: session.createdAt,
    avatarId: session.avatarId || "kid-boy",
    avatars,
    ownedUnique: Object.keys(regular).filter((id) => idleIds.has(id)).length,
    ownedUniqueAll: Object.keys(regular).length,
    starCount: collectionStarCount(inventory, shell.cardIndex || [], session.numberedByCard || {}),
    totalCards: idleTotal,
    unseenCount: session.unseenPulls?.length ?? 0,
    revision: Number(session.stateRevision) || 0,
    preparedPulls: session.preparedPulls || [],
    idleCapacity: IDLE_BACKLOG_CAP,
    idleIntervalMs: IDLE_INTERVAL_MS,
    idleStarterReady: IDLE_STARTER_READY,
    idlePackSize: IDLE_PACK_SIZE,
    nextIdleAt: session.nextIdleAt,
    idlePullCount: session.idlePullCount ?? 0,
    packAvailable: Boolean((session.unseenPulls || []).length),
    highestRank: earned,
    season: { ...publicSeasons(now), history: seasonHistoryOf(session) },
    loginStreak: session.loginStreak || 0,
    visitStreak: session.visitStreak || 0,
    streakCalendar: publicStreakCalendar(session, { electionPreview }),
    factionId: session.factionId || null,
    binderSlug: session.publicBinderSlug || null,
    referralCode: session.referralCode || null,
    referralLevel: referralLevelGate(shell.gameConfig),
    numberedCopies: heldNumberedCopies(session),
    progression: {
      level,
      totalLevels,
      campaignLevels: ranks.length,
      rank: rankNameAt(level, ranks),
      nextRank: level < totalLevels ? rankNameAt(level + 1, ranks) : null,
      unique,
      climbed,
      prestige: prestigeOf(session).count,
      canPrestige: level >= totalLevels && !(session.pendingRankRewards || []).length,
      start,
      target,
      remaining: Math.max(0, target - climbed),
      percent: target ? Math.max(0, Math.min(100, Math.round((climbed / target) * 100))) : 100,
      teaser: shell.gameConfig?.progression?.teaser || "האם תגיעו לדרגת ראש הממשלה?",
      pendingRewards: [...(session.pendingRankRewards || [])],
    },
    pendingTradeNotices: publicTradeNotices(session),
    tradeUnlocked: Boolean(session.tradeUnlocked) || avatarLevel >= UNLOCK_LEVEL,
    tradeUnlockLevel: UNLOCK_LEVEL,
    tradeUnlockTarget: cardsForLevel(UNLOCK_LEVEL, overrides),
    maxActiveTrades: Math.max(1, Number(process.env.MAX_ACTIVE_TRADES) || 3),
    claimedAchievementRewards: [...(session.claimedAchievementRewards || [])],
    inventory: session.inventory || {},
    // Binder חדש/ישן sort. Without it the first paint after a refresh falls back to set order.
    acquiredAt: session.acquiredAt && typeof session.acquiredAt === "object" ? session.acquiredAt : {},
    lastAcquiredAt: session.lastAcquiredAt && typeof session.lastAcquiredAt === "object" ? session.lastAcquiredAt : {},
    favorites: session.favorites || [],
    eventCounts: {
      source_opened: Number(session.eventCounts?.source_opened) || 0,
      share_created: Number(session.eventCounts?.share_created) || 0,
    },
    now,
  };
}
