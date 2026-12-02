import { collectionStarCount } from "./visible-sets.js";
import { levelThresholds } from "./progression.js";
import { IDLE_BACKLOG_CAP, IDLE_INTERVAL_MS, IDLE_STARTER_READY } from "./idle-config.js";
import { publicTradeNotices } from "./trade-notices.js";
import { publicStreakCalendar } from "./streak-calendar.js";
import { referralStarGate } from "./referral.js";
import { heldNumberedCopies, jerusalemDay, progressionUnique, regularInventory } from "./numbered.js";
import { currentSeasonId, publicSeasons } from "../public/seasons.js";
import { bestLevelEver, seasonHighestRank, seasonHistoryOf } from "./session-season.js";

function jerusalemWeek(ms = Date.now()) {
  const day = jerusalemDay(ms);
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function slimPublicState(session, shell, now = Date.now(), { electionPreview = false } = {}) {
  const season = currentSeasonId(now);
  const idleIds = new Set(shell.seasonIdleCardIds?.[season] || shell.idleCardIds || []);
  const inventory = session.inventory || {};
  // Numbered copies are not regular copies (level progress, unique counts).
  const regular = regularInventory(inventory, session.numberedByCard || {});
  const unique = progressionUnique(inventory, session.numberedByCard || {}, (id) => idleIds.has(id));
  const ranks = shell.gameConfig?.progression?.rankNames || ["אזרח סקרן"];
  const totalLevels = Math.max(2, ranks.length);
  const idleTotal = idleIds.size || shell.totals?.idleEligible || 1;
  const thresholds = levelThresholds(idleTotal, totalLevels, shell.gameConfig?.progression?.thresholdOverrides);
  const computedLevel = thresholds.reduce((result, threshold, index) => unique >= threshold ? index + 1 : result, 1);
  const level = Math.max(computedLevel, Math.min(ranks.length, seasonHighestRank(session, season)));
  const avatarLevel = bestLevelEver(session, level);
  const capped = Math.min(level, totalLevels);
  const start = thresholds[capped - 1] ?? 0;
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
    nextIdleAt: session.nextIdleAt,
    idlePullCount: session.idlePullCount ?? 0,
    packAvailable: Boolean((session.unseenPulls || []).length),
    highestRank: seasonHighestRank(session, season),
    season: { ...publicSeasons(now), history: seasonHistoryOf(session) },
    loginStreak: session.loginStreak || 0,
    visitStreak: session.visitStreak || 0,
    streakCalendar: publicStreakCalendar(session, { electionPreview }),
    factionId: session.factionId || null,
    binderSlug: session.publicBinderSlug || null,
    referralCode: session.referralCode || null,
    referralStars: referralStarGate(shell.gameConfig),
    numberedCopies: heldNumberedCopies(session),
    progression: {
      level,
      totalLevels,
      campaignLevels: ranks.length,
      rank: ranks[level - 1] || ranks[0],
      nextRank: level < totalLevels ? ranks[level] : null,
      unique,
      start,
      target,
      remaining: Math.max(0, target - unique),
      percent: target ? Math.max(0, Math.min(100, Math.round((unique / target) * 100))) : 100,
      teaser: shell.gameConfig?.progression?.teaser || "האם תגיעו לדרגת ראש הממשלה?",
      pendingRewards: [...(session.pendingRankRewards || [])],
    },
    pendingTradeNotices: publicTradeNotices(session),
    tradeUnlocked: Boolean(session.tradeUnlocked) || Object.keys(inventory).length >= 15,
    tradeUnlockTarget: 15,
    maxActiveTrades: Math.max(1, Number(process.env.MAX_ACTIVE_TRADES) || 3),
    tradeBonusClaimedThisWeek: session.tradeBonusWeek === jerusalemWeek(now),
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
