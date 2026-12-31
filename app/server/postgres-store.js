import { currentSeasonId } from "../public/seasons.js";
import { bestLevelEver, seasonRankLevel } from "./session-season.js";
import pg from "pg";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { keepRecentInstances } from "./inventory-credit.js";
import { cardHolderSnapshotFresh, normalizeState } from "./store.js";
import { factionStandingsFromCollectors } from "./faction-standings.js";
import { guardPool, postgresPoolOptions } from "./postgres-pool.js";
import {
  drawNumberedIndex,
  jerusalemDay,
  moveOwnedCard,
  numberPoolFromStored,
  regularCopyCount,
  regularInventory,
  returnNumberedIndex,
  rollNumberedStamp,
  usesNumberedPool,
  takePlainInstanceForCard,
} from "./numbered.js";
import { DAILY_ACTIVE_DEFINITION, emptyTodayPulse, jerusalemDayRange } from "../public/today-pulse.js";
import { collectorBoardsBySeason, numberedTotal, takeCollectorBoard, takeNumberedBoard, takePrestigeBoard } from "./collector-board.js";
import { raceTargetForSavedFaction, visibleDailyRaceLeaders } from "./daily-race.js";
import {
  LEAGUE_MAX,
  leagueMemberScore,
  leaveLeagueMembership,
  newLeagueCode,
  normalizeLeagueCode,
} from "./leagues.js";
import { ensurePublicBinderSlug, normalizePublicBinderSlug } from "./public-binder.js";
import { newReferralCode, normalizeInviteCode } from "./referral.js";
import { collectionStars } from "./stars.js";
import { enqueueAcceptedTradeNotice } from "./trade-notices.js";
import {
  TRADE_MESSAGES_HE,
  canAcceptTrade as canCompleteTrade,
  movedCardIdsFromVerdict,
  normalizeStoredTrade,
  ownerCanOfferCards,
  parseCreateTradeInput,
  publicTradeView,
  reservedOfferCopies,
  tradeRecordFromSides,
  validateTradeShape,
} from "./trade-core.js";

const { Pool } = pg;

const MIGRATIONS = [
  ["001_runtime_state", "001_runtime_state.sql"],
  ["002_normalized_runtime", "002_normalized_runtime.sql"],
  ["003_launch_reliability", "003_launch_reliability.sql"],
  ["004_numbered_streaks", "004_numbered_streaks.sql"],
  ["005_card_holder_snapshot", "005_card_holder_snapshot.sql"],
  ["006_numbered_grant_cadence", "006_numbered_grant_cadence.sql"],
  ["007_instances_seen_at_index", "007_instances_seen_at_index.sql"],
  ["008_numbered_chance", "008_numbered_chance.sql"],
  ["009_numbered_pool", "009_numbered_pool.sql"],
  ["010_referral_code", "010_referral_code.sql"],
  ["011_referral_invited_by", "011_referral_invited_by.sql"],
  ["012_enhanced_trades", "012_enhanced_trades.sql"],
  ["013_content_pipeline", "013_content_pipeline.sql"],
  ["014_pipeline_quotes_per_article", "014_pipeline_quotes_per_article.sql"],
  ["015_poll_votes", "015_poll_votes.sql"],
];

function iso(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function emptySession(token, createdAt) {
  return {
    displayName: `שחקן ${token.slice(0, 4)}`,
    avatarId: "kid-boy",
    createdAt,
    nextDailyAt: null,
    dryPacks: 0,
    packCount: 0,
    inventory: {},
    instances: [],
    packs: [],
    eventCounts: {},
    factionId: null,
    tradeCount: 0,
    eventClaims: {},
    favorites: [],
    hiddenTradeIds: [],
    idleAnchorAt: createdAt,
    nextIdleAt: null,
    unseenPulls: [],
    preparedPulls: [],
    idleDuplicateStreak: 0,
    idlePullCount: 0,
    highestRank: 1,
    claimedRankRewards: [],
    pendingRankRewards: [],
    pendingTradeNotices: [],
    quizWonDay: null,
    currentQuiz: null,
    loginDay: null,
    loginStreak: 0,
    bestLoginStreak: 0,
    visitDay: null,
    visitDates: [],
    visitStreak: 0,
    bestVisitStreak: 0,
    visitStreakClaims: [],
    visitDateClaims: [],
    pendingStreakReward: null,
    streakCalendarAckDay: null,
    streakPrizeSkipped: false,
    achievementsEarned: {},
    claimedAchievementRewards: [],
    tradeUnlocked: false,
    publicBinderSlug: ensurePublicBinderSlug({}),
    referralCode: null,
    invitedBy: null,
    referralRewardedAt: null,
  };
}

function extrasFromSession(session) {
  return {
    eventCounts: session.eventCounts || {},
    eventClaims: session.eventClaims || {},
    favorites: session.favorites || [],
    unseenPulls: session.unseenPulls || [],
    preparedPulls: session.preparedPulls || [],
    claimedRankRewards: session.claimedRankRewards || [],
    pendingRankRewards: session.pendingRankRewards || [],
    pendingTradeNotices: session.pendingTradeNotices || [],
    ...(session.prestige ? { prestige: session.prestige } : {}),
    ...(session.season ? { season: session.season } : {}),
    ...(Array.isArray(session.seasonHistory) && session.seasonHistory.length ? { seasonHistory: session.seasonHistory } : {}),
    currentQuiz: session.currentQuiz || null,
    loginDay: session.loginDay || null,
    loginStreak: session.loginStreak || 0,
    bestLoginStreak: Math.max(Number(session.bestLoginStreak) || 0, session.loginStreak || 0),
    visitDay: session.visitDay || null,
    visitDates: Array.isArray(session.visitDates) ? session.visitDates : [],
    visitStreak: session.visitStreak || 0,
    bestVisitStreak: Math.max(Number(session.bestVisitStreak) || 0, session.visitStreak || 0),
    visitStreakClaims: session.visitStreakClaims || [],
    visitDateClaims: session.visitDateClaims || [],
    pendingStreakReward: session.pendingStreakReward || null,
    streakCalendarAckDay: session.streakCalendarAckDay || null,
    streakPrizeSkipped: Boolean(session.streakPrizeSkipped),
    achievementsEarned: session.achievementsEarned || {},
    claimedAchievementRewards: session.claimedAchievementRewards || [],
    tradeUnlocked: Boolean(session.tradeUnlocked),
    publicBinderSlug: session.publicBinderSlug || null,
    referralCode: normalizeInviteCode(session.referralCode),
    invitedBy: session.invitedBy || null,
    referralRewardedAt: session.referralRewardedAt || null,
    stateRevision: Number(session.stateRevision) || 0,
    hiddenTradeIds: Array.isArray(session.hiddenTradeIds) ? session.hiddenTradeIds.slice(-200) : [],
  };
}

function recordsBy(items, key) {
  return new Map(items.map((item) => [item[key], item]));
}

function changedRecords(previous, next, key) {
  const before = recordsBy(previous, key);
  return next.filter((item) => JSON.stringify(before.get(item[key])) !== JSON.stringify(item));
}

function removedRecordIds(previous, next, key) {
  const remaining = new Set(next.map((item) => item[key]));
  return previous.map((item) => item[key]).filter((id) => !remaining.has(id));
}

function sessionRowState(session) {
  return {
    displayName: session.displayName,
    avatarId: session.avatarId || "kid-boy",
    nextDailyAt: session.nextDailyAt,
    dryPacks: session.dryPacks || 0,
    packCount: session.packCount || 0,
    factionId: session.factionId,
    tradeCount: session.tradeCount || 0,
    idleAnchorAt: session.idleAnchorAt,
    nextIdleAt: session.nextIdleAt,
    idleDuplicateStreak: session.idleDuplicateStreak || 0,
    idlePullCount: session.idlePullCount || 0,
    highestRank: session.highestRank || 1,
    quizWonDay: session.quizWonDay,
    extras: extrasFromSession(session),
  };
}

export function sessionDeltas(previous, session) {
  const beforeInventory = previous.inventory || {};
  const nextInventory = session.inventory || {};
  const inventoryUpserts = Object.entries(nextInventory)
    .filter(([cardId, copies]) => copies > 0 && beforeInventory[cardId] !== copies)
    .map(([cardId, copies]) => ({ cardId, copies }));
  const inventoryDeletes = Object.keys(beforeInventory)
    .filter((cardId) => !nextInventory[cardId]);
  const beforeInstances = keepRecentInstances(previous.instances);
  const nextInstances = keepRecentInstances(session.instances);
  const beforePacks = (previous.packs || []).slice(-100);
  const nextPacks = (session.packs || []).slice(-100);
  return {
    sessionChanged: JSON.stringify(sessionRowState(previous)) !== JSON.stringify(sessionRowState(session)),
    inventoryUpserts,
    inventoryDeletes,
    instanceUpserts: changedRecords(beforeInstances, nextInstances, "instanceId"),
    instanceDeletes: removedRecordIds(beforeInstances, nextInstances, "instanceId"),
    packUpserts: changedRecords(beforePacks, nextPacks, "packId"),
    packDeletes: removedRecordIds(beforePacks, nextPacks, "packId"),
  };
}

export class PostgresStore {
  constructor(connectionString, { ssl = false, now = () => Date.now(), numberedRandom = Math.random, pool = null } = {}) {
    if (pool) {
      this.transactionPooling = false;
      this.pool = pool;
    } else {
      const poolOptions = postgresPoolOptions(connectionString, { ssl });
      this.transactionPooling = poolOptions.connectionString !== connectionString;
      this.pool = guardPool(new Pool(poolOptions));
    }
    this.transaction = new AsyncLocalStorage();
    this.requestSessions = new AsyncLocalStorage();
    this.sessionCache = new Map();
    this.now = now;
    this.numberedRandom = numberedRandom;
    this.holderRefresh = null;
    this.holderSnapshot = null;
    this.holderTableReady = false;
    this.leaguesTableReady = false;
  }

  executor() {
    return this.transaction.getStore() || this.pool;
  }

  remember(token, session) {
    if (token && session) (this.requestSessions.getStore() || this.sessionCache).set(token, session);
    return session;
  }

  withRequest(operation) {
    return this.requestSessions.run(new Map(), operation);
  }

  async init() {
    const client = await this.pool.connect();
    let studioConfig = null;
    let migrationLock = false;
    try {
      const versions = MIGRATIONS.map(([version]) => version);
      const schemaResult = await client.query(
        "SELECT to_regclass('public.kalpi_schema_migrations') AS migrations",
      );
      let appliedVersions = new Set();
      if (schemaResult.rows[0]?.migrations) {
        const appliedResult = await client.query(
          "SELECT version FROM kalpi_schema_migrations WHERE version = ANY($1::text[])",
          [versions],
        );
        appliedVersions = new Set(appliedResult.rows.map(({ version }) => version));
      }
      if (appliedVersions.size !== versions.length) {
        // Session pooler can take an advisory lock. Transaction pooler (Vercel :6543)
        // cannot, but every checked-in migration is CREATE/ADD IF NOT EXISTS.
        if (!this.transactionPooling) {
          await client.query("SELECT pg_advisory_lock(hashtext('kalpi-schema-migrations'))");
          migrationLock = true;
        }
        await client.query(`
          CREATE TABLE IF NOT EXISTS kalpi_schema_migrations (
            version TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);
        const appliedResult = await client.query(
          "SELECT version FROM kalpi_schema_migrations WHERE version = ANY($1::text[])",
          [versions],
        );
        appliedVersions = new Set(appliedResult.rows.map(({ version }) => version));
        for (const [version, fileName] of MIGRATIONS) {
          if (appliedVersions.has(version)) continue;
          const sql = await readFile(new URL(`./migrations/${fileName}`, import.meta.url), "utf8");
          if (this.transactionPooling) {
            await client.query(sql);
            await client.query(
              "INSERT INTO kalpi_schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING",
              [version],
            );
            continue;
          }
          await client.query("BEGIN");
          try {
            await client.query(sql);
            await client.query(
              "INSERT INTO kalpi_schema_migrations (version) VALUES ($1)",
              [version],
            );
            await client.query("COMMIT");
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          }
        }
      }
      studioConfig = await this.importLegacyState(client);
    } finally {
      if (migrationLock) {
        await client.query("SELECT pg_advisory_unlock(hashtext('kalpi-schema-migrations'))").catch(() => {});
      }
      client.release();
    }
    return { studioConfig };
  }

  async importLegacyState(client) {
    const bootstrap = await client.query(`
      SELECT
        (
          SELECT state
          FROM kalpi_runtime_state
          WHERE id = 1 AND NOT EXISTS (SELECT 1 FROM kalpi_sessions)
        ) AS legacy_state,
        (
          SELECT config
          FROM kalpi_studio_config
          WHERE id = 1
        ) AS studio_config
    `);
    const { legacy_state: legacyState, studio_config: studioConfig } = bootstrap.rows[0];
    if (!legacyState) return studioConfig || null;
    const state = normalizeState(legacyState);
    for (const [token, session] of Object.entries(state.sessions || {})) {
      await this.insertSessionRow(client, token, session);
    }
    for (const trade of state.trades || []) {
      await client.query(
        `INSERT INTO kalpi_trades (
           trade_id, owner_token, offered_card_id, wanted_card_id, status,
           created_at, expires_at, accepted_at, accepted_by, cancelled_at,
           offered_mode, wanted_mode, offered_card_ids, wanted_card_ids,
           accepted_offered_card_id, accepted_wanted_card_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16)
         ON CONFLICT (trade_id) DO NOTHING`,
        [
          trade.tradeId,
          trade.ownerToken,
          trade.offeredCardId,
          trade.wantedCardId,
          trade.status,
          trade.createdAt,
          trade.expiresAt,
          trade.acceptedAt,
          trade.acceptedBy,
          trade.cancelledAt || null,
          trade.offeredMode || "and",
          trade.wantedMode || "and",
          JSON.stringify(trade.offeredCardIds || [trade.offeredCardId]),
          JSON.stringify(trade.wantedCardIds || [trade.wantedCardId]),
          trade.acceptedOfferedCardId || null,
          trade.acceptedWantedCardId || null,
        ],
      );
    }
    for (const event of state.analytics?.events || []) {
      await client.query(
        `INSERT INTO kalpi_events (event_id, type, session_token, payload, recorded_at)
         VALUES ($1,$2,$3,$4::jsonb,$5)
         ON CONFLICT (event_id) DO NOTHING`,
        [
          event.eventId || randomUUID(),
          event.type,
          event.sessionToken || null,
          JSON.stringify(event),
          event.recordedAt,
        ],
      );
    }
    for (const [factionId, packs] of Object.entries(state.factions || {})) {
      await client.query(
        `INSERT INTO kalpi_factions (faction_id, packs) VALUES ($1,$2)
         ON CONFLICT (faction_id) DO UPDATE SET packs = EXCLUDED.packs`,
        [factionId, packs],
      );
    }
    return studioConfig || null;
  }

  async insertSessionRow(client, token, session) {
    await client.query(
      `INSERT INTO kalpi_sessions (
         token, display_name, avatar_id, created_at, next_daily_at, dry_packs, pack_count,
         faction_id, trade_count, idle_anchor_at, next_idle_at, idle_duplicate_streak,
         idle_pull_count, highest_rank, quiz_won_day, extras
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb)
       ON CONFLICT (token) DO NOTHING`,
      [
        token,
        session.displayName,
        session.avatarId || "kid-boy",
        session.createdAt,
        session.nextDailyAt,
        session.dryPacks || 0,
        session.packCount || 0,
        session.factionId,
        session.tradeCount || 0,
        session.idleAnchorAt,
        session.nextIdleAt,
        session.idleDuplicateStreak || 0,
        session.idlePullCount || 0,
        session.highestRank || 1,
        session.quizWonDay,
        JSON.stringify(extrasFromSession(session)),
      ],
    );
    for (const [cardId, copies] of Object.entries(session.inventory || {})) {
      if (!copies) continue;
      await client.query(
        `INSERT INTO kalpi_inventory (session_token, card_id, copies)
         VALUES ($1,$2,$3)
         ON CONFLICT (session_token, card_id) DO UPDATE SET copies = EXCLUDED.copies`,
        [token, cardId, copies],
      );
    }
    for (const instance of session.instances || []) {
      await client.query(
        `INSERT INTO kalpi_instances (
           instance_id, session_token, card_id, finish, pulled_at, is_new, acquired_by, seen_at,
           numbered_index, numbered_of
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (instance_id) DO UPDATE SET
           session_token = EXCLUDED.session_token,
           card_id = EXCLUDED.card_id,
           finish = EXCLUDED.finish,
           pulled_at = EXCLUDED.pulled_at,
           is_new = EXCLUDED.is_new,
           acquired_by = EXCLUDED.acquired_by,
           seen_at = EXCLUDED.seen_at,
           numbered_index = EXCLUDED.numbered_index,
           numbered_of = EXCLUDED.numbered_of`,
        [
          instance.instanceId,
          token,
          instance.cardId,
          instance.finish,
          instance.pulledAt,
          Boolean(instance.isNew),
          instance.acquiredBy || null,
          instance.seenAt || null,
          instance.numberedIndex || null,
          instance.numberedOf || null,
        ],
      );
    }
    for (const pack of session.packs || []) {
      await client.query(
        `INSERT INTO kalpi_packs (pack_id, session_token, mode, pulled_at, next_daily_at, cards)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb)
         ON CONFLICT (pack_id) DO NOTHING`,
        [
          pack.packId,
          token,
          pack.mode || null,
          pack.pulledAt,
          pack.nextDailyAt || null,
          JSON.stringify(pack.cards || []),
        ],
      );
    }
  }

  async persist() {
    return undefined;
  }

  async refresh() {
    (this.requestSessions.getStore() || this.sessionCache).clear();
  }

  async health() {
    await this.pool.query("SELECT 1");
    return { ok: true, backend: "postgres" };
  }

  async hydrateSession(token) {
    if (!token) return null;
    const sessions = this.requestSessions.getStore() || this.sessionCache;
    if (sessions.has(token)) return sessions.get(token);
    const session = await this.loadSession(token);
    return session ? this.remember(token, session) : null;
  }

  getSession(token) {
    const sessions = this.requestSessions.getStore() || this.sessionCache;
    return token ? sessions.get(token) ?? null : null;
  }

  async loadSession(token, { forUpdate = false } = {}) {
    if (!token) return null;
    const lock = forUpdate ? " FOR UPDATE OF session" : "";
    const sessionResult = await this.executor().query(
      `SELECT
         session.*,
         COALESCE((
           SELECT jsonb_object_agg(inventory.card_id, inventory.copies)
           FROM kalpi_inventory AS inventory
           WHERE inventory.session_token = session.token
         ), '{}'::jsonb) AS inventory_state,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'instanceId', instance.instance_id,
             'cardId', instance.card_id,
             'finish', instance.finish,
             'pulledAt', instance.pulled_at,
             'isNew', instance.is_new,
             'acquiredBy', instance.acquired_by,
             'seenAt', instance.seen_at,
             'numberedIndex', instance.numbered_index,
             'numberedOf', instance.numbered_of
           ) ORDER BY instance.pulled_at ASC)
           FROM kalpi_instances AS instance
           WHERE instance.session_token = session.token
         ), '[]'::jsonb) AS instance_state,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'packId', pack.pack_id,
             'mode', pack.mode,
             'pulledAt', pack.pulled_at,
             'nextDailyAt', pack.next_daily_at,
             'cards', pack.cards
           ) ORDER BY pack.pulled_at ASC)
           FROM kalpi_packs AS pack
           WHERE pack.session_token = session.token
         ), '[]'::jsonb) AS pack_state
       FROM kalpi_sessions AS session
       WHERE session.token = $1${lock}`,
      [token],
    );
    const row = sessionResult.rows[0];
    if (!row) return null;
    const extras = row.extras || {};
    return {
      displayName: row.display_name,
      avatarId: row.avatar_id,
      createdAt: iso(row.created_at),
      nextDailyAt: iso(row.next_daily_at),
      dryPacks: row.dry_packs,
      packCount: row.pack_count,
      inventory: row.inventory_state || {},
      instances: row.instance_state.map((item) => ({
        ...item,
        pulledAt: iso(item.pulledAt),
        seenAt: iso(item.seenAt),
      })),
      packs: row.pack_state.map((item) => ({
        ...item,
        pulledAt: iso(item.pulledAt),
        nextDailyAt: iso(item.nextDailyAt),
        cards: item.cards || [],
      })),
      eventCounts: extras.eventCounts || {},
      factionId: row.faction_id,
      tradeCount: row.trade_count,
      eventClaims: extras.eventClaims || {},
      favorites: extras.favorites || [],
      idleAnchorAt: iso(row.idle_anchor_at),
      nextIdleAt: iso(row.next_idle_at),
      unseenPulls: extras.unseenPulls || [],
      preparedPulls: extras.preparedPulls || [],
      idleDuplicateStreak: row.idle_duplicate_streak,
      idlePullCount: row.idle_pull_count,
      highestRank: row.highest_rank,
      claimedRankRewards: extras.claimedRankRewards || [],
      pendingRankRewards: extras.pendingRankRewards || [],
      pendingTradeNotices: extras.pendingTradeNotices || [],
      ...(extras.prestige ? { prestige: extras.prestige } : {}),
      ...(extras.season ? { season: extras.season } : {}),
      ...(Array.isArray(extras.seasonHistory) ? { seasonHistory: extras.seasonHistory } : {}),
      quizWonDay: row.quiz_won_day,
      currentQuiz: extras.currentQuiz || null,
      loginDay: extras.loginDay || null,
      loginStreak: extras.loginStreak || 0,
      bestLoginStreak: Math.max(Number(extras.bestLoginStreak) || 0, extras.loginStreak || 0),
      visitDay: extras.visitDay || null,
      visitDates: Array.isArray(extras.visitDates) ? extras.visitDates : [],
      visitStreak: extras.visitStreak || 0,
      bestVisitStreak: Math.max(Number(extras.bestVisitStreak) || 0, extras.visitStreak || 0),
      visitStreakClaims: extras.visitStreakClaims || [],
      visitDateClaims: extras.visitDateClaims || [],
      pendingStreakReward: extras.pendingStreakReward || null,
      streakCalendarAckDay: extras.streakCalendarAckDay || null,
      streakPrizeSkipped: Boolean(extras.streakPrizeSkipped),
      achievementsEarned: extras.achievementsEarned || {},
      claimedAchievementRewards: extras.claimedAchievementRewards || [],
      tradeUnlocked: Boolean(extras.tradeUnlocked),
      publicBinderSlug: extras.publicBinderSlug || null,
      referralCode: normalizeInviteCode(extras.referralCode),
      invitedBy: extras.invitedBy || null,
      referralRewardedAt: extras.referralRewardedAt || null,
      stateRevision: Number(extras.stateRevision) || 0,
      hiddenTradeIds: Array.isArray(extras.hiddenTradeIds) ? extras.hiddenTradeIds : [],
    };
  }

  async saveSession(token, session, previous) {
    if (!previous) throw new Error("SESSION_SNAPSHOT_REQUIRED");
    const client = this.executor();
    const deltas = sessionDeltas(previous, session);
    const hasCollectionChanges = [
      deltas.inventoryUpserts,
      deltas.inventoryDeletes,
      deltas.instanceUpserts,
      deltas.instanceDeletes,
      deltas.packUpserts,
      deltas.packDeletes,
    ].some(({ length }) => length);
    if (!deltas.sessionChanged && !hasCollectionChanges) {
      this.remember(token, session);
      return;
    }
    if (deltas.inventoryUpserts.length || deltas.inventoryDeletes.length) {
      this.invalidateCardHolderSnapshot();
    }
    // Only real writes advance the revision (the row lock serializes them), so no-op settles stay free.
    session.stateRevision = (Number(previous.stateRevision) || 0) + 1;
    await client.query(
      `WITH session_update AS (
         UPDATE kalpi_sessions SET
           display_name = $2,
           avatar_id = $3,
           next_daily_at = $4,
           dry_packs = $5,
           pack_count = $6,
           faction_id = $7,
           trade_count = $8,
           idle_anchor_at = $9,
           next_idle_at = $10,
           idle_duplicate_streak = $11,
           idle_pull_count = $12,
           highest_rank = $13,
           quiz_won_day = $14,
           extras = $15::jsonb,
           updated_at = NOW()
         WHERE token = $1
         RETURNING token
       ),
       inventory_input AS (
         SELECT item->>'cardId' AS card_id, (item->>'copies')::integer AS copies
         FROM jsonb_array_elements($16::jsonb) AS item
       ),
       inventory_upsert AS (
         INSERT INTO kalpi_inventory (session_token, card_id, copies)
         SELECT $1, card_id, copies FROM inventory_input
         ON CONFLICT (session_token, card_id) DO UPDATE SET copies = EXCLUDED.copies
         RETURNING card_id
       ),
       inventory_delete AS (
         DELETE FROM kalpi_inventory
         WHERE session_token = $1 AND card_id = ANY($17::text[])
         RETURNING card_id
       ),
       instance_input AS (
         SELECT
           item->>'instanceId' AS instance_id,
           item->>'cardId' AS card_id,
           item->>'finish' AS finish,
           (item->>'pulledAt')::timestamptz AS pulled_at,
           COALESCE((item->>'isNew')::boolean, false) AS is_new,
           NULLIF(item->>'acquiredBy', '') AS acquired_by,
           NULLIF(item->>'seenAt', '')::timestamptz AS seen_at,
           NULLIF(item->>'numberedIndex', '')::integer AS numbered_index,
           NULLIF(item->>'numberedOf', '')::integer AS numbered_of
         FROM jsonb_array_elements($18::jsonb) AS item
       ),
       instance_upsert AS (
         INSERT INTO kalpi_instances (
           instance_id, session_token, card_id, finish, pulled_at, is_new, acquired_by, seen_at,
           numbered_index, numbered_of
         )
         SELECT instance_id, $1, card_id, finish, pulled_at, is_new, acquired_by, seen_at,
           numbered_index, numbered_of
         FROM instance_input
         ON CONFLICT (instance_id) DO UPDATE SET
           session_token = EXCLUDED.session_token,
           card_id = EXCLUDED.card_id,
           finish = EXCLUDED.finish,
           pulled_at = EXCLUDED.pulled_at,
           is_new = EXCLUDED.is_new,
           acquired_by = EXCLUDED.acquired_by,
           seen_at = EXCLUDED.seen_at,
           numbered_index = EXCLUDED.numbered_index,
           numbered_of = EXCLUDED.numbered_of
         RETURNING instance_id
       ),
       instance_delete AS (
         DELETE FROM kalpi_instances
         WHERE session_token = $1 AND instance_id = ANY($19::text[])
         RETURNING instance_id
       ),
       pack_input AS (
         SELECT
           item->>'packId' AS pack_id,
           NULLIF(item->>'mode', '') AS mode,
           (item->>'pulledAt')::timestamptz AS pulled_at,
           NULLIF(item->>'nextDailyAt', '')::timestamptz AS next_daily_at,
           COALESCE(item->'cards', '[]'::jsonb) AS cards
         FROM jsonb_array_elements($20::jsonb) AS item
       ),
       pack_upsert AS (
         INSERT INTO kalpi_packs (pack_id, session_token, mode, pulled_at, next_daily_at, cards)
         SELECT pack_id, $1, mode, pulled_at, next_daily_at, cards FROM pack_input
         ON CONFLICT (pack_id) DO UPDATE SET
           mode = EXCLUDED.mode,
           next_daily_at = EXCLUDED.next_daily_at,
           cards = EXCLUDED.cards
         RETURNING pack_id
       ),
       pack_delete AS (
         DELETE FROM kalpi_packs
         WHERE session_token = $1 AND pack_id = ANY($21::text[])
         RETURNING pack_id
       )
       SELECT token FROM session_update`,
      [
        token,
        session.displayName,
        session.avatarId || "kid-boy",
        session.nextDailyAt,
        session.dryPacks || 0,
        session.packCount || 0,
        session.factionId,
        session.tradeCount || 0,
        session.idleAnchorAt,
        session.nextIdleAt,
        session.idleDuplicateStreak || 0,
        session.idlePullCount || 0,
        session.highestRank || 1,
        session.quizWonDay,
        JSON.stringify(extrasFromSession(session)),
        JSON.stringify(deltas.inventoryUpserts),
        deltas.inventoryDeletes,
        JSON.stringify(deltas.instanceUpserts),
        deltas.instanceDeletes,
        JSON.stringify(deltas.packUpserts),
        deltas.packDeletes,
      ],
    );
    this.remember(token, session);
  }

  exclusive(operation) {
    if (this.transaction.getStore()) return operation();
    return this.pool.connect().then(async (client) => {
      try {
        await client.query("BEGIN");
        const result = await this.transaction.run(client, operation);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    });
  }

  async tokenForReferralCode(code) {
    const normalized = normalizeInviteCode(code);
    if (!normalized) return null;
    const found = await this.executor().query(
      `SELECT token FROM kalpi_sessions WHERE extras->>'referralCode' = $1 LIMIT 1`,
      [normalized],
    );
    return found.rows[0]?.token || null;
  }

  async freshReferralCode() {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const code = newReferralCode();
      if (!(await this.tokenForReferralCode(code))) return code;
    }
    return newReferralCode();
  }

  async listInvited(inviterToken) {
    if (!inviterToken) return [];
    const found = await this.executor().query(
      `SELECT token FROM kalpi_sessions WHERE extras->>'invitedBy' = $1`,
      [inviterToken],
    );
    const sessions = [];
    for (const row of found.rows) {
      const session = await this.loadSession(row.token);
      if (session?.invitedBy === inviterToken) sessions.push(session);
    }
    return sessions;
  }

  /**
   * The referrals list in two queries, whatever the invite count:
   * no full-session loads, just what listReferralRows reads.
   */
  async listInvitedSummaries(inviterToken) {
    if (!inviterToken) return [];
    const [found, numbered] = await Promise.all([
      this.executor().query(
        `SELECT s.token, s.display_name, s.highest_rank,
                s.extras->'season' AS season, s.extras->'seasonHistory' AS season_history, s.extras->'prestige' AS prestige,
                s.extras->>'referralCode' AS referral_code,
                s.extras->>'referralRewardedAt' AS referral_rewarded_at,
                COALESCE(json_object_agg(i.card_id, i.copies) FILTER (WHERE i.card_id IS NOT NULL), '{}') AS inventory
         FROM kalpi_sessions s
         LEFT JOIN kalpi_inventory i ON i.session_token = s.token
         WHERE s.extras->>'invitedBy' = $1
         GROUP BY s.token`,
        [inviterToken],
      ),
      this.executor().query(
        `SELECT i.session_token, i.card_id, COUNT(*)::int AS copies
         FROM kalpi_instances i
         JOIN kalpi_sessions s ON s.token = i.session_token
         WHERE s.extras->>'invitedBy' = $1
           AND i.numbered_index > 0
           AND NOT (COALESCE(s.extras->'unseenPulls', '[]'::jsonb) ? i.instance_id)
         GROUP BY i.session_token, i.card_id`,
        [inviterToken],
      ),
    ]);
    const numberedByToken = new Map();
    for (const row of numbered.rows) {
      const bag = numberedByToken.get(row.session_token) || {};
      bag[row.card_id] = Number(row.copies) || 0;
      numberedByToken.set(row.session_token, bag);
    }
    return found.rows.map((row) => ({
      token: row.token,
      displayName: row.display_name,
      referralCode: normalizeInviteCode(row.referral_code),
      invitedBy: inviterToken,
      referralRewardedAt: row.referral_rewarded_at || null,
      inventory: row.inventory || {},
      numberedByCard: numberedByToken.get(row.token) || {},
      highestRank: row.highest_rank || 1,
      season: row.season,
      seasonHistory: row.season_history,
      prestige: row.prestige,
    }));
  }

  async ensureReferralCode(token) {
    const session = this.getSession(token) || await this.loadSession(token);
    if (!session) return null;
    if (session.referralCode) return session.referralCode;
    return this.withSession(token, async (current) => {
      if (!current.referralCode) current.referralCode = await this.freshReferralCode();
      return current.referralCode;
    });
  }

  async createSession(now, { inviteCode } = {}) {
    return this.exclusive(async () => {
      const token = randomUUID();
      const invitedBy = await this.tokenForReferralCode(inviteCode);
      const session = emptySession(token, now);
      session.referralCode = await this.freshReferralCode();
      session.invitedBy = invitedBy && invitedBy !== token ? invitedBy : null;
      await this.insertSessionRow(this.executor(), token, session);
      this.remember(token, session);
      return token;
    });
  }

  async getPublicBinder(slug) {
    const normalized = normalizePublicBinderSlug(slug);
    if (!normalized) return null;
    const found = await this.executor().query(
      `SELECT token FROM kalpi_sessions WHERE extras->>'publicBinderSlug' = $1 LIMIT 1`,
      [normalized],
    );
    const token = found.rows[0]?.token;
    return token ? this.loadSession(token) : null;
  }

  async ensureBinderSlug(token) {
    const session = await this.loadSession(token);
    if (!session) return null;
    if (normalizePublicBinderSlug(session.publicBinderSlug)) return session;
    await this.withSession(token, (current) => {
      ensurePublicBinderSlug(current);
    });
    return this.loadSession(token);
  }

  async withSession(token, mutator) {
    const run = async () => {
      const session = await this.loadSession(token, { forUpdate: true });
      if (!session) return null;
      const previous = structuredClone(session);
      const result = await mutator(session);
      await this.saveSession(token, session, previous);
      return result;
    };
    return this.transaction.getStore() ? run() : this.exclusive(run);
  }

  async idempotent(token, key, route, operation) {
    if (!key) return { ...(await operation()), replayed: false };
    return this.exclusive(async () => {
      await this.executor().query(
        "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
        [token, key],
      );
      const existing = await this.executor().query(
        `SELECT route, response_status, response_body
         FROM kalpi_idempotency
         WHERE session_token = $1 AND idempotency_key = $2`,
        [token, key],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].route !== route) {
          return { status: 409, body: { error: "IDEMPOTENCY_KEY_REUSED" }, replayed: true };
        }
        return {
          status: existing.rows[0].response_status,
          body: existing.rows[0].response_body,
          replayed: true,
        };
      }
      const result = await operation();
      // Only persist idempotent responses for 2xx successes so transient/precondition 4xx errors never lock out retries.
      if (result.status >= 200 && result.status < 300) {
        await this.executor().query(
          `INSERT INTO kalpi_idempotency (
             session_token, idempotency_key, route, response_status, response_body
           ) VALUES ($1,$2,$3,$4,$5::jsonb)`,
          [token, key, route, result.status, JSON.stringify(result.body)],
        );
      }
      return { ...result, replayed: false };
    });
  }

  async submitReport(report) {
    const result = await this.executor().query(
      `INSERT INTO kalpi_reports (
         report_id, session_token, card_id, category, details, page_path,
         status, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,'open',$7,$7)
       ON CONFLICT (report_id) DO NOTHING
       RETURNING report_id`,
      [
        report.reportId,
        report.sessionToken,
        report.cardId,
        report.category,
        report.details,
        report.pagePath,
        report.createdAt,
      ],
    );
    return { reportId: report.reportId, queued: true, replayed: result.rowCount === 0 };
  }

  async listReports() {
    const result = await this.pool.query(
      `SELECT report_id, card_id, category, details, page_path, status,
              reviewer_note, created_at, updated_at
       FROM kalpi_reports
       ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'reviewing' THEN 1 ELSE 2 END,
                created_at ASC
       LIMIT 500`,
    );
    return result.rows.map((row) => ({
      reportId: row.report_id,
      cardId: row.card_id,
      category: row.category,
      details: row.details,
      pagePath: row.page_path,
      status: row.status,
      reviewerNote: row.reviewer_note,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    }));
  }

  async updateReport(reportId, status, reviewerNote, updatedAt) {
    const result = await this.pool.query(
      `UPDATE kalpi_reports
       SET status = $2, reviewer_note = $3, updated_at = $4
       WHERE report_id = $1
       RETURNING report_id`,
      [reportId, status, reviewerNote, updatedAt],
    );
    return result.rowCount > 0;
  }

  async recordEvent(event) {
    const eventId = event.eventId || randomUUID();
    const result = await this.executor().query(
      `WITH inserted AS (
         INSERT INTO kalpi_events (event_id, type, session_token, payload, recorded_at)
         VALUES ($1,$2,$3,$4::jsonb,$5)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING 1
       )
       UPDATE kalpi_sessions
       SET extras = jsonb_set(
         extras,
         ARRAY['eventCounts', $2],
         to_jsonb(COALESCE((extras #>> ARRAY['eventCounts', $2])::integer, 0) + 1),
         true
       )
       WHERE token = $3 AND EXISTS (SELECT 1 FROM inserted)
       RETURNING token`,
      [
        eventId,
        event.type,
        event.sessionToken || null,
        JSON.stringify(event),
        event.recordedAt,
      ],
    );
    const cached = this.getSession(event.sessionToken);
    if (result.rowCount && cached) {
      cached.eventCounts[event.type] = (cached.eventCounts[event.type] ?? 0) + 1;
    }
    return event;
  }

  async activitySummary() {
    const counts = {};
    const [events, pulse] = await Promise.all([
      this.pool.query(
        "SELECT type, session_token FROM kalpi_events ORDER BY recorded_at DESC LIMIT 5000",
      ),
      this.todayPulse(),
    ]);
    const sessions = new Set();
    for (const event of events.rows) {
      counts[event.type] = (counts[event.type] ?? 0) + 1;
      if (event.session_token) sessions.add(event.session_token);
    }
    return {
      counts,
      participatingSessions: sessions.size,
      fixture: false,
      label: "Recorded PoC activity",
      todayPulse: pulse,
    };
  }

  async todayPulse(now = Date.now()) {
    const day = jerusalemDay(now);
    try {
      const result = await this.pool.query(
        `SELECT COUNT(*)::int AS packs, COUNT(DISTINCT session_token)::int AS users
         FROM kalpi_instances
         WHERE acquired_by = 'idle'
           AND pulled_at IS NOT NULL
           AND pulled_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Jerusalem'
           AND pulled_at < ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Jerusalem'`,
        [day],
      );
      return {
        day,
        packs: Number(result.rows[0]?.packs) || 0,
        users: Number(result.rows[0]?.users) || 0,
      };
    } catch {
      return emptyTodayPulse(now);
    }
  }

  async dailyUserSeries(days = 14, now = Date.now()) {
    const range = jerusalemDayRange(days, now);
    const start = range[0];
    const endExclusive = range[range.length - 1];
    const byDay = new Map(range.map((day) => [day, { day, packs: 0, users: 0 }]));
    try {
      const result = await this.pool.query(
        `SELECT (seen_at AT TIME ZONE 'Asia/Jerusalem')::date::text AS day,
                COUNT(*)::int AS packs,
                COUNT(DISTINCT session_token)::int AS users
         FROM kalpi_instances
         WHERE seen_at IS NOT NULL
           AND seen_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Jerusalem'
           AND seen_at < (($2::date) + 1)::timestamp AT TIME ZONE 'Asia/Jerusalem'
           AND COALESCE(acquired_by, '') NOT LIKE '%debug%'
           AND COALESCE(acquired_by, '') NOT LIKE '%simulated%'
         GROUP BY 1`,
        [start, endExclusive],
      );
      for (const row of result.rows) {
        if (!byDay.has(row.day)) continue;
        byDay.set(row.day, {
          day: row.day,
          packs: Number(row.packs) || 0,
          users: Number(row.users) || 0,
        });
      }
    } catch {
      /* empty series below */
    }
    return {
      metric: "daily_active_users",
      definition: DAILY_ACTIVE_DEFINITION,
      timezone: "Asia/Jerusalem",
      days: range.length,
      series: range.map((day) => byDay.get(day)),
    };
  }

  async setFaction(token, factionId) {
    return this.withSession(token, (session) => {
      session.factionId = factionId;
      return factionId;
    });
  }

  async votePoll(token, pollId, choice) {
    await this.executor().query(
      `INSERT INTO kalpi_poll_votes (poll_id, session_token, choice) VALUES ($1,$2,$3)
       ON CONFLICT (poll_id, session_token) DO UPDATE SET choice = EXCLUDED.choice, voted_at = NOW()`,
      [pollId, token, choice],
    );
  }

  async pollResults(token) {
    const result = await this.executor().query(
      `SELECT poll_id, choice, COUNT(*)::int AS votes, BOOL_OR(session_token = $1) AS mine
       FROM kalpi_poll_votes
       GROUP BY poll_id, choice`,
      [token],
    );
    const mine = {};
    const counts = {};
    for (const row of result.rows) {
      (counts[row.poll_id] ??= {})[row.choice] = Number(row.votes);
      if (row.mine) mine[row.poll_id] = row.choice;
    }
    return { mine, counts };
  }

  async setDisplayName(token, displayName) {
    return this.withSession(token, (session) => {
      session.displayName = displayName;
      return displayName;
    });
  }

  async setAvatar(token, avatarId) {
    return this.withSession(token, (session) => {
      session.avatarId = avatarId;
      return avatarId;
    });
  }

  async incrementFaction(factionId, amount = 1) {
    if (!factionId) return;
    await this.executor().query(
      `INSERT INTO kalpi_factions (faction_id, packs) VALUES ($1,$2)
       ON CONFLICT (faction_id) DO UPDATE SET packs = kalpi_factions.packs + EXCLUDED.packs`,
      [factionId, amount],
    );
  }

  async createTrade({ sessionToken, offered, wanted, offeredCardId, wantedCardId, createdAt, expiresAt, maxActiveTrades = 3 }) {
    return this.exclusive(async () => {
      const parsed = offered && wanted
        ? { offered, wanted }
        : parseCreateTradeInput({ offeredCardId, wantedCardId });
      const shape = validateTradeShape(parsed);
      if (!shape.ok) return { error: shape.code, messageHe: shape.messageHe };
      const session = await this.loadSession(sessionToken, { forUpdate: true });
      if (!session) return null;
      const open = await this.executor().query(
        `SELECT * FROM kalpi_trades
         WHERE owner_token = $1 AND status = 'open' AND expires_at > $2
         ORDER BY created_at DESC`,
        [sessionToken, createdAt],
      );
      if (open.rows.length >= Math.max(1, maxActiveTrades)) return { blocked: true, existing: this.tradeFromRow(open.rows[0]) };
      const openTrades = (await this.executor().query(
        `SELECT * FROM kalpi_trades WHERE owner_token = $1 AND status = 'open' AND expires_at > $2`,
        [sessionToken, createdAt],
      )).rows.map((row) => this.tradeFromRow(row));
      const canOffer = ownerCanOfferCards(
        session,
        openTrades,
        sessionToken,
        parsed.offered.cardIds,
        createdAt,
        regularCopyCount,
      );
      if (!canOffer.ok) return { error: "NOT_OWNED", messageHe: TRADE_MESSAGES_HE.NOT_OWNED, cardId: canOffer.cardId };
      const trade = tradeRecordFromSides({
        tradeId: randomUUID(),
        ownerToken: sessionToken,
        offered: parsed.offered,
        wanted: parsed.wanted,
        createdAt,
        expiresAt,
      });
      await this.executor().query(
        `INSERT INTO kalpi_trades (
           trade_id, owner_token, offered_card_id, wanted_card_id, status, created_at, expires_at,
           offered_mode, wanted_mode, offered_card_ids, wanted_card_ids
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb)`,
        [
          trade.tradeId,
          sessionToken,
          trade.offeredCardId,
          trade.wantedCardId,
          "open",
          createdAt,
          expiresAt,
          trade.offeredMode,
          trade.wantedMode,
          JSON.stringify(trade.offeredCardIds),
          JSON.stringify(trade.wantedCardIds),
        ],
      );
      return trade;
    });
  }

  async simulateTradeMatch({ tradeId, sessionToken, acceptedAt, finish }) {
    return this.exclusive(async () => {
      const tradeRow = await this.executor().query(
        "SELECT * FROM kalpi_trades WHERE trade_id = $1 FOR UPDATE",
        [tradeId],
      );
      const trade = this.tradeFromRow(tradeRow.rows[0]);
      const session = await this.loadSession(sessionToken, { forUpdate: true });
      if (!trade || trade.ownerToken !== sessionToken || trade.status !== "open" || regularCopyCount(session, trade.offeredCardId) < 1) {
        return null;
      }
      const previous = structuredClone(session);
      session.inventory[trade.offeredCardId] -= 1;
      takePlainInstanceForCard(session, trade.offeredCardId);
      if (!session.inventory[trade.offeredCardId]) delete session.inventory[trade.offeredCardId];
      session.inventory[trade.wantedCardId] = (session.inventory[trade.wantedCardId] ?? 0) + 1;
      session.instances.push({
        instanceId: randomUUID(),
        cardId: trade.wantedCardId,
        finish,
        pulledAt: acceptedAt,
        isNew: regularCopyCount(session, trade.wantedCardId) === 1,
        acquiredBy: "simulated-trade",
      });
      session.tradeCount += 1;
      trade.status = "matched-demo";
      trade.acceptedAt = acceptedAt;
      trade.acceptedBy = "simulated-matching-user";
      await this.saveSession(sessionToken, session, previous);
      await this.executor().query(
        `UPDATE kalpi_trades SET status = $2, accepted_at = $3, accepted_by = $4 WHERE trade_id = $1`,
        [tradeId, trade.status, trade.acceptedAt, trade.acceptedBy],
      );
      return trade;
    });
  }

  async acceptTrade({
    tradeId,
    sessionToken,
    acceptedAt,
    offeredCardId = null,
    wantedCardId = null,
    offeredFinishes = {},
    wantedFinishes = {},
  }) {
    return this.exclusive(async () => {
      const tradeRow = await this.executor().query(
        "SELECT * FROM kalpi_trades WHERE trade_id = $1 FOR UPDATE",
        [tradeId],
      );
      const trade = this.tradeFromRow(tradeRow.rows[0]);
      if (!trade || trade.status !== "open" || Date.parse(trade.expiresAt || 0) <= Date.parse(acceptedAt) || trade.ownerToken === sessionToken) {
        return {
          ok: false,
          error: "ACCEPT_FAILED",
          code: "ACCEPT_FAILED",
          messageHe: TRADE_MESSAGES_HE.ACCEPT_FAILED,
        };
      }
      for (const lockToken of [trade.ownerToken, sessionToken].sort()) {
        await this.loadSession(lockToken, { forUpdate: true });
      }
      const owner = await this.loadSession(trade.ownerToken);
      const accepter = await this.loadSession(sessionToken);
      const openTrades = (await this.executor().query(
        `SELECT * FROM kalpi_trades WHERE status = 'open' AND expires_at > $1`,
        [acceptedAt],
      )).rows.map((row) => this.tradeFromRow(row));
      const verdict = canCompleteTrade(trade, {
        owner,
        accepter: { ...accepter, token: sessionToken },
        trades: openTrades,
        at: acceptedAt,
        regularCopyCountFn: regularCopyCount,
        offeredCardId,
        wantedCardId,
      });
      if (!verdict.ok) {
        return {
          ok: false,
          error: verdict.code || "ACCEPT_FAILED",
          code: verdict.code || "ACCEPT_FAILED",
          messageHe: verdict.messageHe || TRADE_MESSAGES_HE.ACCEPT_FAILED,
        };
      }
      const previousOwner = structuredClone(owner);
      const previousAccepter = structuredClone(accepter);
      for (const cardId of verdict.offeredCardIds) {
        moveOwnedCard(owner, accepter, cardId, {
          acquiredBy: "trade-accepted",
          pulledAt: acceptedAt,
          finish: offeredFinishes[cardId] || offeredFinishes.default,
          instanceId: randomUUID(),
        });
      }
      for (const cardId of verdict.wantedCardIds) {
        moveOwnedCard(accepter, owner, cardId, {
          acquiredBy: "trade-accepted",
          pulledAt: acceptedAt,
          finish: wantedFinishes[cardId] || wantedFinishes.default,
          instanceId: randomUUID(),
        });
      }
      owner.tradeCount += 1;
      accepter.tradeCount += 1;
      trade.acceptedOfferedCardId = verdict.acceptedOfferedCardId;
      trade.acceptedWantedCardId = verdict.acceptedWantedCardId;
      trade.status = "accepted";
      trade.acceptedAt = acceptedAt;
      trade.acceptedBy = sessionToken;
      let accepterMoved = movedCardIdsFromVerdict(verdict);
      try {
        const ownerMoved = movedCardIdsFromVerdict(verdict, { viewer: "owner" });
        accepterMoved = movedCardIdsFromVerdict(verdict);
        enqueueAcceptedTradeNotice(owner, trade, {
          acceptedAt,
          accepterName: accepter.displayName,
          ownerName: owner.displayName,
          receivedCardIds: ownerMoved.receivedCardIds,
          givenCardIds: ownerMoved.givenCardIds,
        });
      } catch {
        /* Notice / id shaping is display-only. The transfer already happened. */
      }
      await this.saveSession(trade.ownerToken, owner, previousOwner);
      await this.saveSession(sessionToken, accepter, previousAccepter);
      await this.executor().query(
        `UPDATE kalpi_trades
         SET status = $2, accepted_at = $3, accepted_by = $4,
             accepted_offered_card_id = $5, accepted_wanted_card_id = $6
         WHERE trade_id = $1`,
        [tradeId, trade.status, trade.acceptedAt, trade.acceptedBy, trade.acceptedOfferedCardId, trade.acceptedWantedCardId],
      );
      return {
        ...trade,
        ...accepterMoved,
      };
    });
  }

  async expireTrades(currentAt) {
    const result = await this.pool.query(
      `UPDATE kalpi_trades SET status = 'expired'
       WHERE status = 'open' AND expires_at <= $1`,
      [currentAt],
    );
    return result.rowCount > 0;
  }

  async cancelTrade({ tradeId, sessionToken, cancelledAt }) {
    return this.exclusive(async () => {
      const result = await this.executor().query(
        `UPDATE kalpi_trades
         SET status = 'cancelled', cancelled_at = $3
         WHERE trade_id = $1 AND owner_token = $2 AND status = 'open'
         RETURNING *`,
        [tradeId, sessionToken, cancelledAt],
      );
      return this.tradeFromRow(result.rows[0]);
    });
  }

  async clearOpenTradesDebug(cancelledAt) {
    const result = await this.pool.query(
      `UPDATE kalpi_trades SET status = 'cancelled', cancelled_at = $2 WHERE status = 'open'`,
      [cancelledAt],
    );
    return { cleared: result.rowCount || 0 };
  }

  tradeFromRow(row) {
    if (!row) return null;
    return normalizeStoredTrade({
      tradeId: row.trade_id,
      ownerToken: row.owner_token,
      offeredCardId: row.offered_card_id,
      wantedCardId: row.wanted_card_id,
      offeredMode: row.offered_mode,
      wantedMode: row.wanted_mode,
      offeredCardIds: row.offered_card_ids,
      wantedCardIds: row.wanted_card_ids,
      acceptedOfferedCardId: row.accepted_offered_card_id,
      acceptedWantedCardId: row.accepted_wanted_card_id,
      status: row.status,
      createdAt: iso(row.created_at),
      expiresAt: iso(row.expires_at),
      acceptedAt: iso(row.accepted_at),
      acceptedBy: row.accepted_by,
      cancelledAt: iso(row.cancelled_at),
    });
  }

  async hideTrade({ tradeId, sessionToken }) {
    const found = await this.pool.query(
      "SELECT owner_token, status FROM kalpi_trades WHERE trade_id = $1",
      [tradeId],
    );
    const row = found.rows[0];
    if (!row || row.status !== "open" || row.owner_token === sessionToken) return null;
    return this.withSession(sessionToken, (session) => {
      session.hiddenTradeIds ??= [];
      if (!session.hiddenTradeIds.includes(tradeId)) session.hiddenTradeIds.push(tradeId);
      if (session.hiddenTradeIds.length > 200) session.hiddenTradeIds = session.hiddenTradeIds.slice(-200);
      return { tradeId };
    });
  }

  async reservedOfferCopiesFor(sessionToken, cardId, at) {
    const result = await this.executor().query(
      `SELECT * FROM kalpi_trades WHERE owner_token = $1 AND status = 'open' AND expires_at > $2`,
      [sessionToken, at],
    );
    return reservedOfferCopies(result.rows.map((row) => this.tradeFromRow(row)), sessionToken, cardId, at);
  }

  async listTrades(token, { tradeUnlockLevel = 0 } = {}) {
    const current = token ? await this.hydrateSession(token) : null;
    const hidden = new Set(current?.hiddenTradeIds || []);
    const currentUnlocked = Boolean(current?.tradeUnlocked)
      || bestLevelEver(current || {}) >= tradeUnlockLevel;
    const result = await this.pool.query(
      `SELECT t.*, owner.display_name AS owner_label
       FROM kalpi_trades t
       JOIN kalpi_sessions owner ON owner.token = t.owner_token
       WHERE t.status = 'open' OR t.owner_token = $1 OR t.accepted_by = $1
       ORDER BY t.created_at DESC
       LIMIT 100`,
      [token],
    );
    const trades = result.rows.map((row) => this.tradeFromRow(row));
    const ownerTokens = [...new Set(trades.map((trade) => trade.ownerToken))];
    const owners = new Map();
    for (const ownerToken of ownerTokens) {
      owners.set(ownerToken, await this.hydrateSession(ownerToken));
    }
    return result.rows.filter((row) => row.owner_token === token || !hidden.has(row.trade_id)).map((row) => {
      const trade = this.tradeFromRow(row);
      const view = publicTradeView(trade, {
        token,
        ownerSession: owners.get(trade.ownerToken),
        viewerSession: current ? { ...current, token } : null,
        trades,
        at: null,
        regularCopyCountFn: regularCopyCount,
      });
      return {
        ...view,
        ownerLabel: row.owner_label || "שחקן קְלָפִי",
        ...(currentUnlocked ? {} : { canAccept: false }),
      };
    });
  }

  async leaderboardSummary(cards = [], now = Date.now(), currentToken = null) {
    const cardsById = new Map(cards.map((card) => [card.id, card]));
    const [sessions, numbered] = await Promise.all([
      this.pool.query(
        `SELECT s.token, s.display_name, s.idle_pull_count, s.pack_count,
                s.avatar_id, s.faction_id, s.highest_rank, COALESCE((s.extras->>'season')::integer, 1) AS season,
                COALESCE((s.extras->'prestige'->>'count')::integer, 0) AS prestige,
                COALESCE((s.extras->>'loginStreak')::integer, 0) AS login_streak,
                COALESCE((s.extras->>'visitStreak')::integer, 0) AS visit_streak,
                s.extras->>'publicBinderSlug' AS binder_slug,
                COALESCE(json_object_agg(i.card_id, i.copies) FILTER (WHERE i.card_id IS NOT NULL), '{}') AS inventory
         FROM kalpi_sessions s
         LEFT JOIN kalpi_inventory i ON i.session_token = s.token
         GROUP BY s.token`,
      ),
      this.pool.query(
        `SELECT session_token, card_id, COUNT(*)::int AS copies
         FROM kalpi_instances
         WHERE numbered_index > 0 AND seen_at IS NOT NULL
         GROUP BY session_token, card_id`,
      ),
    ]);
    const numberedByToken = new Map();
    for (const row of numbered.rows) {
      const bag = numberedByToken.get(row.session_token) || {};
      bag[row.card_id] = row.copies;
      numberedByToken.set(row.session_token, bag);
    }
    const entries = sessions.rows
      .map((row) => {
        const inventory = row.inventory || {};
        return {
          label: row.display_name,
          ownedUnique: Object.keys(regularInventory(inventory, numberedByToken.get(row.token) || {})).length,
          stars: collectionStars(inventory, cardsById, numberedByToken.get(row.token) || {}),
          numbered: numberedTotal(numberedByToken.get(row.token)),
          packs: row.idle_pull_count ?? row.pack_count,
          current: row.token === currentToken,
          avatarId: row.avatar_id || "kid-boy",
          factionId: row.faction_id || null,
          loginStreak: row.login_streak || 0,
          visitStreak: row.visit_streak || 0,
          rankLevel: seasonRankLevel(row.highest_rank, row.season, currentSeasonId()),
        prestige: row.prestige || 0,
          binderSlug: row.binder_slug || null,
        };
      });
    const allCollectors = [...entries]
      .sort((a, b) => b.stars - a.stars || b.ownedUnique - a.ownedUnique || b.packs - a.packs)
      .map((entry, index) => ({ ...entry, rank: index + 1 }));
    const { collectors, collectorCount, yourCollectorRank } = takeCollectorBoard(allCollectors);
    const collectorsBySeason = collectorBoardsBySeason(sessions.rows.map((row, index) => ({
      entry: entries[index],
      inventory: row.inventory || {},
      numbered: numberedByToken.get(row.token) || {},
    })), cardsById, now);
    collectorsBySeason.prestige = takePrestigeBoard(allCollectors);
    const numberedBoard = takeNumberedBoard(allCollectors);
    const factions = factionStandingsFromCollectors(allCollectors);

    const partyIds = [...new Set(cards.filter(({ set }) => set !== "SYS" && !String(set).startsWith("special-")).map(({ set }) => set))].sort();
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(now));
    const viewerFaction = currentToken
      ? sessions.rows.find((row) => row.token === currentToken)?.faction_id || null
      : null;
    const targetPartyId = raceTargetForSavedFaction(viewerFaction, partyIds);
    // Race score = cards of the saved party OPENED today (seen_at, Jerusalem day); see daily-race.js.
    // Half-open range [Jerusalem midnight, next Jerusalem midnight) so kalpi_instances_seen_at_idx
    // (migration 007) applies; equal to (seen_at AT TIME ZONE 'Asia/Jerusalem')::date = $1, DST included.
    // No saved party: no board, and no scan.
    const packRows = targetPartyId ? await this.pool.query(
      `SELECT i.session_token, s.display_name, i.card_id, i.acquired_by,
              s.avatar_id, s.faction_id, s.highest_rank, COALESCE((s.extras->>'season')::integer, 1) AS season,
                COALESCE((s.extras->'prestige'->>'count')::integer, 0) AS prestige,
              COALESCE((s.extras->>'loginStreak')::integer, 0) AS login_streak,
              COALESCE((s.extras->>'visitStreak')::integer, 0) AS visit_streak,
              s.extras->>'publicBinderSlug' AS binder_slug
       FROM kalpi_instances i
       JOIN kalpi_sessions s ON s.token = i.session_token
       WHERE i.seen_at IS NOT NULL
         AND i.seen_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Jerusalem'
         AND i.seen_at < ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Jerusalem'`,
      [day],
    ) : { rows: [] };
    const dailyCounts = new Map();
    for (const row of packRows.rows) {
      const existing = dailyCounts.get(row.session_token) || {
        label: row.display_name,
        current: row.session_token === currentToken,
        avatarId: row.avatar_id || "kid-boy",
        factionId: row.faction_id || null,
        loginStreak: row.login_streak || 0,
        visitStreak: row.visit_streak || 0,
        rankLevel: seasonRankLevel(row.highest_rank, row.season, currentSeasonId()),
        prestige: row.prestige || 0,
        binderSlug: row.binder_slug || null,
        cards: 0,
      };
      const acquiredBy = String(row.acquired_by || "");
      const scores = !acquiredBy.includes("trade") && !acquiredBy.includes("debug")
        && cardsById.get(row.card_id)?.set === targetPartyId;
      if (scores) existing.cards += 1;
      dailyCounts.set(row.session_token, existing);
    }
    if (targetPartyId && currentToken && !dailyCounts.has(currentToken)) {
      const current = sessions.rows.find((row) => row.token === currentToken);
      dailyCounts.set(currentToken, {
        label: current?.display_name || "שחקן קְלָפִי",
        current: true,
        avatarId: current?.avatar_id || "kid-boy",
        factionId: current?.faction_id || null,
        loginStreak: current?.login_streak || 0,
        visitStreak: current?.visit_streak || 0,
        rankLevel: seasonRankLevel(current?.highest_rank, current?.season, currentSeasonId()),
        prestige: current?.prestige || 0,
        binderSlug: current?.binder_slug || null,
        cards: 0,
      });
    }
    const allDailyParty = [...dailyCounts.values()].sort((a, b) => b.cards - a.cards);
    const dailyParty = targetPartyId ? visibleDailyRaceLeaders(allDailyParty) : [];
    const targetPartyNameHe = targetPartyId
      ? (cards.find((card) => card.set === targetPartyId)?.setNameHe || targetPartyId)
      : null;
    return {
      collectors,
      collectorCount,
      yourCollectorRank,
      collectorsBySeason,
      ...numberedBoard,
      factions,
      dailyChallenge: { day, targetPartyId, targetPartyNameHe, leaders: dailyParty },
      fixture: false,
      label: "Real activity in this local PoC",
    };
  }

  async claimNumberedStamp(key, max, every = 30) {
    if (!usesNumberedPool(key)) return null;
    const cap = Math.max(0, Math.round(Number(max) || 0));
    if (!cap) return null;
    const draw = async (db) => {
      const current = await db.query(
        "SELECT issued, remaining FROM kalpi_numbered_issued WHERE stamp_key = $1 FOR UPDATE",
        [key],
      );
      const row = current.rows[0];
      const pool = numberPoolFromStored(row?.remaining ?? row?.issued ?? 0, cap);
      if (!rollNumberedStamp(cap - pool.length, cap, every, this.numberedRandom)) return null;
      const drawn = drawNumberedIndex(pool, this.numberedRandom);
      if (!drawn) return null;
      await db.query(
        `INSERT INTO kalpi_numbered_issued (stamp_key, issued, remaining)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (stamp_key) DO UPDATE
         SET issued = EXCLUDED.issued,
             remaining = EXCLUDED.remaining`,
        [key, cap - drawn.pool.length, JSON.stringify(drawn.pool)],
      );
      return { index: drawn.index, of: cap };
    };
    if (this.transaction.getStore()) return draw(this.executor());
    return this.exclusive(() => draw(this.executor()));
  }

  async returnNumberedStamp(key, index, max) {
    if (!usesNumberedPool(key)) return [];
    const cap = Math.max(0, Math.round(Number(max) || 0));
    if (!cap) return [];
    const putBack = async (db) => {
      const current = await db.query(
        "SELECT issued, remaining FROM kalpi_numbered_issued WHERE stamp_key = $1 FOR UPDATE",
        [key],
      );
      const row = current.rows[0];
      const pool = returnNumberedIndex(numberPoolFromStored(row?.remaining ?? row?.issued ?? 0, cap), index, cap);
      await db.query(
        `INSERT INTO kalpi_numbered_issued (stamp_key, issued, remaining)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (stamp_key) DO UPDATE
         SET issued = EXCLUDED.issued,
             remaining = EXCLUDED.remaining`,
        [key, cap - pool.length, JSON.stringify(pool)],
      );
      return pool;
    };
    if (this.transaction.getStore()) return putBack(this.executor());
    return this.exclusive(() => putBack(this.executor()));
  }

  async ensureHolderSnapshotTable() {
    if (this.holderTableReady) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS kalpi_card_holder_snapshot (
        id SMALLINT PRIMARY KEY CHECK (id = 1),
        holders JSONB NOT NULL DEFAULT '{}'::jsonb,
        numbered_holders JSONB NOT NULL DEFAULT '{}'::jsonb,
        computed_at TIMESTAMPTZ
      )`);
    this.holderTableReady = true;
  }

  invalidateCardHolderSnapshot() {
    this.holderSnapshot = { holders: {}, numberedHolders: {}, computedAt: null };
  }

  async readCardHolderSnapshot() {
    if (this.holderSnapshot && this.holderSnapshot.computedAt === null) {
      return this.holderSnapshot;
    }
    if (this.holderSnapshot?.computedAt) return this.holderSnapshot;
    await this.ensureHolderSnapshotTable();
    const result = await this.pool.query(
      `SELECT holders, numbered_holders, computed_at
       FROM kalpi_card_holder_snapshot
       WHERE id = 1`,
    );
    const row = result.rows[0];
    this.holderSnapshot = {
      holders: row?.holders || {},
      numberedHolders: row?.numbered_holders || {},
      computedAt: row?.computed_at ? iso(row.computed_at) : null,
    };
    return this.holderSnapshot;
  }

  scheduleCardHolderRefresh() {
    if (this.holderRefresh) return this.holderRefresh;
    this.holderRefresh = this.refreshCardHolderSnapshot()
      .catch(() => null)
      .finally(() => {
        this.holderRefresh = null;
      });
    return this.holderRefresh;
  }

  async refreshCardHolderSnapshot() {
    await this.ensureHolderSnapshotTable();
    const [owned, numbered] = await Promise.all([
      this.pool.query(
        // One holder per player with any regular or opened numbered copy: kalpi_inventory counts
        // both (an unopened warehouse copy is not credited yet), one row per (session, card).
        `SELECT i.card_id, COUNT(*)::int AS holders
         FROM kalpi_inventory i
         JOIN kalpi_sessions s ON s.token = i.session_token
         WHERE i.copies > 0
         GROUP BY i.card_id`,
      ),
      this.pool.query(
        `SELECT i.card_id, COUNT(DISTINCT i.session_token)::int AS holders
         FROM kalpi_instances i
         JOIN kalpi_sessions s ON s.token = i.session_token
         WHERE i.numbered_index > 0
         GROUP BY i.card_id`,
      ),
    ]);
    const holders = {};
    const numberedHolders = {};
    for (const row of owned.rows) holders[row.card_id] = row.holders;
    for (const row of numbered.rows) numberedHolders[row.card_id] = row.holders;
    const computedAt = new Date(this.now()).toISOString();
    await this.pool.query(
      `INSERT INTO kalpi_card_holder_snapshot (id, holders, numbered_holders, computed_at)
       VALUES (1, $1::jsonb, $2::jsonb, $3::timestamptz)
       ON CONFLICT (id) DO UPDATE SET
         holders = EXCLUDED.holders,
         numbered_holders = EXCLUDED.numbered_holders,
         computed_at = EXCLUDED.computed_at`,
      [JSON.stringify(holders), JSON.stringify(numberedHolders), computedAt],
    );
    this.holderSnapshot = { holders, numberedHolders, computedAt };
    return this.holderSnapshot;
  }

  async listNumberedPulls() {
    const result = await this.pool.query(
      `SELECT i.card_id, s.display_name, i.numbered_index, i.numbered_of,
              s.extras->>'publicBinderSlug' AS binder_slug
       FROM kalpi_instances i
       JOIN kalpi_sessions s ON s.token = i.session_token
       WHERE i.numbered_index > 0
       ORDER BY i.card_id, i.numbered_index, s.display_name`,
    );
    return result.rows.map((row) => ({
      cardId: row.card_id,
      displayName: String(row.display_name || "").trim() || "שחקן",
      index: Number(row.numbered_index),
      of: Number(row.numbered_of) || 0,
      binderSlug: row.binder_slug || null,
    }));
  }

  async cardHolderSummary() {
    try {
      const snapshot = await this.readCardHolderSnapshot();
      const numberedPulls = await this.listNumberedPulls().catch(() => []);
      if (!snapshot?.computedAt || !cardHolderSnapshotFresh(snapshot, this.now())) {
        const fresh = await this.refreshCardHolderSnapshot();
        return { ...fresh, numberedPulls };
      }
      return { ...snapshot, numberedPulls };
    } catch {
      return { holders: {}, numberedHolders: {}, numberedPulls: [], computedAt: new Date(this.now()).toISOString() };
    }
  }

  async ensureLeaguesTable() {
    if (this.leaguesTableReady) return;
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS kalpi_leagues (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        season_label TEXT NOT NULL,
        owner_token TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        member_tokens JSONB NOT NULL DEFAULT '[]'::jsonb
      )`);
    this.leaguesTableReady = true;
  }

  leagueFromRow(row) {
    if (!row) return null;
    return {
      code: row.code,
      name: row.name,
      createdAt: iso(row.created_at),
      ownerToken: row.owner_token,
      memberTokens: row.member_tokens || [],
    };
  }

  async scoreLeagueMembers(memberTokens, cards = []) {
    const cardsById = new Map(cards.map((card) => [card.id, card]));
    if (!memberTokens.length) return [];
    const [result, numbered] = await Promise.all([
      this.pool.query(
        `SELECT s.token, s.display_name, s.avatar_id, s.faction_id, s.highest_rank, COALESCE((s.extras->>'season')::integer, 1) AS season,
                COALESCE((s.extras->'prestige'->>'count')::integer, 0) AS prestige,
                COALESCE((s.extras->>'loginStreak')::integer, 0) AS login_streak,
                COALESCE((s.extras->>'visitStreak')::integer, 0) AS visit_streak,
                s.extras->>'publicBinderSlug' AS binder_slug,
                COALESCE(json_object_agg(i.card_id, i.copies) FILTER (WHERE i.card_id IS NOT NULL), '{}') AS inventory
         FROM kalpi_sessions s
         LEFT JOIN kalpi_inventory i ON i.session_token = s.token
         WHERE s.token = ANY($1)
         GROUP BY s.token`,
        [memberTokens],
      ),
      this.pool.query(
        `SELECT session_token, card_id, COUNT(*)::int AS copies
         FROM kalpi_instances
         WHERE numbered_index > 0 AND seen_at IS NOT NULL AND session_token = ANY($1)
         GROUP BY session_token, card_id`,
        [memberTokens],
      ),
    ]);
    const numberedByToken = new Map();
    for (const row of numbered.rows) {
      const bag = numberedByToken.get(row.session_token) || {};
      bag[row.card_id] = row.copies;
      numberedByToken.set(row.session_token, bag);
    }
    const byToken = new Map(result.rows.map((row) => [row.token, row]));
    return memberTokens.map((token) => {
      const row = byToken.get(token);
      const session = {
        inventory: row?.inventory || {},
        numberedByCard: numberedByToken.get(token) || {},
      };
      return {
        token,
        label: row?.display_name || "שחקן קְלָפִי",
        avatarId: row?.avatar_id || "kid-boy",
        factionId: row?.faction_id || null,
        loginStreak: row?.login_streak || 0,
        visitStreak: row?.visit_streak || 0,
        rankLevel: seasonRankLevel(row?.highest_rank, row?.season, currentSeasonId()),
        prestige: row?.prestige || 0,
        binderSlug: row?.binder_slug || null,
        ...leagueMemberScore(session, cardsById),
      };
    });
  }

  async createLeague(ownerToken, name, now = this.now()) {
    await this.ensureLeaguesTable();
    return this.exclusive(async () => {
      const owner = await this.loadSession(ownerToken);
      if (!owner) return { error: "UNAUTHORIZED" };
      if (await this.lockedMemberLeagueCount(ownerToken)) return { error: "ALREADY_IN_LEAGUE" };
      let code = newLeagueCode();
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const created = await this.executor().query(
          `INSERT INTO kalpi_leagues (code, name, season_label, owner_token, created_at, member_tokens)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb)
           ON CONFLICT (code) DO NOTHING
           RETURNING *`,
          // season_label stays in the table (NOT NULL) for old rows; leagues have no seasons, so new rows store "".
          [code, name, "", ownerToken, new Date(now).toISOString(), JSON.stringify([ownerToken])],
        );
        if (created.rows[0]) return { league: this.leagueFromRow(created.rows[0]) };
        code = newLeagueCode();
      }
      return { error: "LEAGUE_CREATE_FAILED" };
    });
  }

  async joinLeague(token, rawCode) {
    await this.ensureLeaguesTable();
    return this.exclusive(async () => {
      const session = await this.loadSession(token);
      if (!session) return { error: "UNAUTHORIZED" };
      const code = normalizeLeagueCode(rawCode);
      if (!code) return { error: "LEAGUE_NOT_FOUND" };
      // Same lock order as leave: the player's advisory lock first, then the league row.
      await this.executor().query("SELECT pg_advisory_xact_lock(hashtext($1))", [`kalpi-league:${token}`]);
      const result = await this.executor().query(
        "SELECT * FROM kalpi_leagues WHERE code = $1 FOR UPDATE",
        [code],
      );
      const league = this.leagueFromRow(result.rows[0]);
      if (!league) return { error: "LEAGUE_NOT_FOUND" };
      if (!league.memberTokens.includes(token)) {
        if (await this.lockedMemberLeagueCount(token)) return { error: "ALREADY_IN_LEAGUE" };
        if (league.memberTokens.length >= LEAGUE_MAX) return { error: "LEAGUE_FULL" };
        league.memberTokens.push(token);
        await this.executor().query(
          "UPDATE kalpi_leagues SET member_tokens = $2::jsonb WHERE code = $1",
          [code, JSON.stringify(league.memberTokens)],
        );
      }
      return { league };
    });
  }

  /**
   * Inside a transaction: serialize this player's league changes (advisory lock on the token, so two
   * concurrent create/join calls cannot both pass the one-league check) and count their leagues.
   */
  async lockedMemberLeagueCount(token) {
    await this.executor().query("SELECT pg_advisory_xact_lock(hashtext($1))", [`kalpi-league:${token}`]);
    const result = await this.executor().query(
      "SELECT count(*)::integer AS count FROM kalpi_leagues WHERE member_tokens @> $1::jsonb",
      [JSON.stringify([token])],
    );
    return result.rows[0]?.count || 0;
  }

  async leaveLeague(token, rawCode) {
    await this.ensureLeaguesTable();
    return this.exclusive(async () => {
      const session = await this.loadSession(token);
      if (!session) return { error: "UNAUTHORIZED" };
      const code = normalizeLeagueCode(rawCode);
      if (!code) return { error: "NOT_IN_LEAGUE" };
      await this.executor().query("SELECT pg_advisory_xact_lock(hashtext($1))", [`kalpi-league:${token}`]);
      const result = await this.executor().query(
        "SELECT * FROM kalpi_leagues WHERE code = $1 FOR UPDATE",
        [code],
      );
      const left = leaveLeagueMembership(this.leagueFromRow(result.rows[0]), token);
      if (left.error) return left;
      if (left.deleted) {
        await this.executor().query("DELETE FROM kalpi_leagues WHERE code = $1", [code]);
      } else {
        await this.executor().query(
          "UPDATE kalpi_leagues SET member_tokens = $2::jsonb, owner_token = $3 WHERE code = $1",
          [code, JSON.stringify(left.league.memberTokens), left.league.ownerToken],
        );
      }
      return { left: true, deleted: Boolean(left.deleted) };
    });
  }

  async listLeagues(token) {
    await this.ensureLeaguesTable();
    const result = await this.pool.query(
      `SELECT * FROM kalpi_leagues
       WHERE member_tokens @> $1::jsonb
       ORDER BY created_at DESC`,
      [JSON.stringify([token])],
    );
    return result.rows.map((row) => this.leagueFromRow(row));
  }

  async getLeague(code) {
    await this.ensureLeaguesTable();
    const normalized = normalizeLeagueCode(code);
    if (!normalized) return null;
    const result = await this.pool.query("SELECT * FROM kalpi_leagues WHERE code = $1", [normalized]);
    return this.leagueFromRow(result.rows[0]);
  }

  async ensurePipelineTables() {
    if (this.pipelineTablesReady) return;
    for (const fileName of ["013_content_pipeline.sql", "014_pipeline_quotes_per_article.sql"]) {
      const sql = await readFile(new URL(`./migrations/${fileName}`, import.meta.url), "utf8");
      await this.pool.query(sql);
    }
    this.pipelineTablesReady = true;
  }

  candidateFromRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      sourceUrl: row.source_url,
      publisher: row.publisher || "",
      publishedAt: iso(row.published_at),
      speakerNameHe: row.speaker_name_he || "",
      speakerNameEn: row.speaker_name_en || "",
      partyId: row.party_id || "",
      originalText: row.original_text || "",
      displayText: row.display_text || "",
      quoteStatus: row.quote_status || "exact",
      contextHe: row.context_he || "",
      rationaleHe: row.rationale_he || "",
      suggestedRarity: row.suggested_rarity || "Common",
      suggestedScene: row.suggested_scene || "",
      cardKind: row.card_kind || "quote",
      coverageScore: Number(row.coverage_score) || 0,
      status: row.status || "pending",
      reviewerNotes: row.reviewer_notes || "",
      createdAt: iso(row.created_at),
      reviewedAt: iso(row.reviewed_at),
    };
  }

  weeklySetCardFromRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      setId: row.set_id,
      candidateId: row.candidate_id || null,
      displayCode: row.display_code,
      speakerNameHe: row.speaker_name_he,
      speakerNameEn: row.speaker_name_en || "",
      partyId: row.party_id || "",
      rarity: row.rarity || "Common",
      cardKind: row.card_kind || "quote",
      quoteText: row.quote_text,
      quoteStatus: row.quote_status || "exact",
      sourceUrl: row.source_url || "",
      sourceLabel: row.source_label || "",
      contextHe: row.context_he || "",
      artPrompt: row.art_prompt || "",
      artUrl: row.art_url || "",
      artMeta: row.art_meta || {},
      artStatus: row.art_status || "pending",
      cardOrder: Number(row.card_order) || 1,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  weeklySetFromRow(row, cards = []) {
    if (!row) return null;
    return {
      id: row.id,
      nameHe: row.name_he,
      nameEn: row.name_en || "",
      orderIndex: Number(row.order_index) || 10,
      status: row.status || "draft",
      stylePreset: row.style_preset || {},
      packWeight: Number(row.pack_weight) || 30,
      rarities: row.rarities || { Common: 50, Uncommon: 32, Rare: 18 },
      createdAt: iso(row.created_at),
      publishedAt: iso(row.published_at),
      cards,
    };
  }

  async listQuoteCandidates({ status = null, limit = 200 } = {}) {
    await this.ensurePipelineTables();
    const params = [];
    const where = status && status !== "all" ? (params.push(status), "WHERE status = $1") : "";
    params.push(Math.min(500, Math.max(1, Number(limit) || 200)));
    const result = await this.pool.query(
      `SELECT * FROM kalpi_quote_candidates ${where}
       ORDER BY coverage_score DESC, created_at DESC
       LIMIT $${params.length}`,
      params,
    );
    return result.rows.map((r) => this.candidateFromRow(r));
  }

  async upsertQuoteCandidates(items = []) {
    await this.ensurePipelineTables();
    let inserted = 0;
    let skipped = 0;
    for (const item of items) {
      if (!item?.sourceUrl) {
        skipped += 1;
        continue;
      }
      const id = item.id || `cand-${randomUUID().slice(0, 10)}`;
      const result = await this.pool.query(
        `INSERT INTO kalpi_quote_candidates (
           id, source_url, publisher, published_at, speaker_name_he, speaker_name_en,
           party_id, original_text, display_text, quote_status, context_he, rationale_he,
           suggested_rarity, suggested_scene, coverage_score, status, reviewer_notes, card_kind
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (source_url, display_text) DO NOTHING
         RETURNING id`,
        [
          id,
          item.sourceUrl,
          item.publisher || "",
          item.publishedAt || null,
          item.speakerNameHe || "",
          item.speakerNameEn || "",
          item.partyId || "",
          item.originalText || item.displayText || "",
          item.displayText || item.originalText || "",
          item.quoteStatus || "exact",
          item.contextHe || "",
          item.rationaleHe || "",
          item.suggestedRarity || "Common",
          item.suggestedScene || "",
          Number(item.coverageScore) || 0,
          item.status || "pending",
          item.reviewerNotes || "",
          item.cardKind === "moment" ? "moment" : "quote",
        ],
      );
      if (result.rowCount > 0) inserted += 1;
      else skipped += 1;
    }
    return { inserted, skipped };
  }

  async updateQuoteCandidate(id, patch = {}) {
    await this.ensurePipelineTables();
    const map = {
      speakerNameHe: "speaker_name_he",
      speakerNameEn: "speaker_name_en",
      partyId: "party_id",
      displayText: "display_text",
      originalText: "original_text",
      quoteStatus: "quote_status",
      contextHe: "context_he",
      rationaleHe: "rationale_he",
      suggestedRarity: "suggested_rarity",
      suggestedScene: "suggested_scene",
      status: "status",
      reviewerNotes: "reviewer_notes",
      sourceUrl: "source_url",
      publisher: "publisher",
    };
    const sets = [];
    const params = [id];
    for (const [jsKey, col] of Object.entries(map)) {
      if (patch[jsKey] !== undefined) {
        params.push(patch[jsKey]);
        sets.push(`${col} = $${params.length}`);
      }
    }
    if (patch.status && ["approved", "rejected", "hold", "scheduled", "published"].includes(patch.status)) {
      sets.push("reviewed_at = NOW()");
    }
    if (!sets.length) {
      const row = await this.pool.query("SELECT * FROM kalpi_quote_candidates WHERE id = $1", [id]);
      return this.candidateFromRow(row.rows[0]);
    }
    const result = await this.pool.query(
      `UPDATE kalpi_quote_candidates SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      params,
    );
    return this.candidateFromRow(result.rows[0]);
  }

  async listWeeklySets({ status = null } = {}) {
    await this.ensurePipelineTables();
    const params = [];
    const where = status && status !== "all" ? (params.push(status), "WHERE status = $1") : "";
    const setsResult = await this.pool.query(
      `SELECT * FROM kalpi_weekly_sets ${where} ORDER BY order_index DESC, created_at DESC`,
      params,
    );
    if (!setsResult.rows.length) return [];
    const setIds = setsResult.rows.map((r) => r.id);
    const cardsResult = await this.pool.query(
      `SELECT * FROM kalpi_weekly_set_cards WHERE set_id = ANY($1::text[]) ORDER BY card_order ASC`,
      [setIds],
    );
    const bySet = new Map();
    for (const row of cardsResult.rows) {
      const list = bySet.get(row.set_id) || [];
      list.push(this.weeklySetCardFromRow(row));
      bySet.set(row.set_id, list);
    }
    return setsResult.rows.map((r) => this.weeklySetFromRow(r, bySet.get(r.id) || []));
  }

  async getWeeklySet(setId) {
    await this.ensurePipelineTables();
    const setResult = await this.pool.query("SELECT * FROM kalpi_weekly_sets WHERE id = $1", [setId]);
    if (!setResult.rows[0]) return null;
    const cardsResult = await this.pool.query(
      "SELECT * FROM kalpi_weekly_set_cards WHERE set_id = $1 ORDER BY card_order ASC",
      [setId],
    );
    return this.weeklySetFromRow(setResult.rows[0], cardsResult.rows.map((r) => this.weeklySetCardFromRow(r)));
  }

  async saveWeeklySet(setRecord) {
    await this.ensurePipelineTables();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO kalpi_weekly_sets (
           id, name_he, name_en, order_index, status, style_preset, pack_weight, rarities, published_at
         ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb,$9)
         ON CONFLICT (id) DO UPDATE SET
           name_he = EXCLUDED.name_he,
           name_en = EXCLUDED.name_en,
           order_index = EXCLUDED.order_index,
           status = EXCLUDED.status,
           style_preset = EXCLUDED.style_preset,
           pack_weight = EXCLUDED.pack_weight,
           rarities = EXCLUDED.rarities,
           published_at = COALESCE(EXCLUDED.published_at, kalpi_weekly_sets.published_at)`,
        [
          setRecord.id,
          setRecord.nameHe || setRecord.id,
          setRecord.nameEn || "",
          Number(setRecord.orderIndex) || 10,
          setRecord.status || "draft",
          JSON.stringify(setRecord.stylePreset || {}),
          Number(setRecord.packWeight) || 30,
          JSON.stringify(setRecord.rarities || { Common: 50, Uncommon: 32, Rare: 18 }),
          setRecord.publishedAt || null,
        ],
      );
      if (Array.isArray(setRecord.cards)) {
        for (const [idx, card] of setRecord.cards.entries()) {
          await client.query(
            `INSERT INTO kalpi_weekly_set_cards (
               id, set_id, candidate_id, display_code, speaker_name_he, speaker_name_en,
               party_id, rarity, quote_text, quote_status, source_url, source_label,
               context_he, art_prompt, art_url, art_meta, art_status, card_order, card_kind
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18,$19)
             ON CONFLICT (id) DO UPDATE SET
               display_code = EXCLUDED.display_code,
               card_kind = EXCLUDED.card_kind,
               speaker_name_he = EXCLUDED.speaker_name_he,
               speaker_name_en = EXCLUDED.speaker_name_en,
               party_id = EXCLUDED.party_id,
               rarity = EXCLUDED.rarity,
               quote_text = EXCLUDED.quote_text,
               quote_status = EXCLUDED.quote_status,
               source_url = EXCLUDED.source_url,
               source_label = EXCLUDED.source_label,
               context_he = EXCLUDED.context_he,
               art_prompt = EXCLUDED.art_prompt,
               art_url = EXCLUDED.art_url,
               art_meta = EXCLUDED.art_meta,
               art_status = EXCLUDED.art_status,
               card_order = EXCLUDED.card_order,
               updated_at = NOW()`,
            [
              card.id,
              setRecord.id,
              card.candidateId || null,
              card.displayCode || card.id,
              card.speakerNameHe,
              card.speakerNameEn || "",
              card.partyId || "",
              card.rarity || "Common",
              card.quoteText,
              card.quoteStatus || "exact",
              card.sourceUrl || "",
              card.sourceLabel || "",
              card.contextHe || "",
              card.artPrompt || "",
              card.artUrl || "",
              JSON.stringify(card.artMeta || {}),
              card.artStatus || "pending",
              Number(card.cardOrder) || (idx + 1),
              card.cardKind === "moment" ? "moment" : "quote",
            ],
          );
          if (card.candidateId) {
            await client.query(
              `UPDATE kalpi_quote_candidates SET status = 'scheduled' WHERE id = $1 AND status = 'approved'`,
              [card.candidateId],
            );
          }
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return this.getWeeklySet(setRecord.id);
  }

  async updateWeeklySetCard(setId, cardId, patch = {}) {
    await this.ensurePipelineTables();
    const map = {
      speakerNameHe: "speaker_name_he",
      speakerNameEn: "speaker_name_en",
      partyId: "party_id",
      rarity: "rarity",
      quoteText: "quote_text",
      quoteStatus: "quote_status",
      sourceUrl: "source_url",
      sourceLabel: "source_label",
      contextHe: "context_he",
      artPrompt: "art_prompt",
      artUrl: "art_url",
      artStatus: "art_status",
    };
    const sets = ["updated_at = NOW()"];
    const params = [setId, cardId];
    for (const [jsKey, col] of Object.entries(map)) {
      if (patch[jsKey] !== undefined) {
        params.push(patch[jsKey]);
        sets.push(`${col} = $${params.length}`);
      }
    }
    if (patch.artMeta !== undefined) {
      params.push(JSON.stringify(patch.artMeta || {}));
      sets.push(`art_meta = $${params.length}::jsonb`);
    }
    const result = await this.pool.query(
      `UPDATE kalpi_weekly_set_cards SET ${sets.join(", ")} WHERE set_id = $1 AND id = $2 RETURNING *`,
      params,
    );
    return this.weeklySetCardFromRow(result.rows[0]);
  }

  async publishWeeklySet(setId, publishedAt = new Date().toISOString()) {
    await this.ensurePipelineTables();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        `UPDATE kalpi_weekly_sets SET status = 'published', published_at = $2 WHERE id = $1 RETURNING id`,
        [setId, publishedAt],
      );
      if (!updated.rowCount) {
        await client.query("ROLLBACK");
        return null;
      }
      await client.query(
        `UPDATE kalpi_quote_candidates SET status = 'published'
         WHERE id IN (SELECT candidate_id FROM kalpi_weekly_set_cards WHERE set_id = $1 AND candidate_id IS NOT NULL)`,
        [setId],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return this.getWeeklySet(setId);
  }

  async recordScrapeRun(run) {
    await this.ensurePipelineTables();
    const id = run.id || `scrape-${randomUUID().slice(0, 8)}`;
    await this.pool.query(
      `INSERT INTO kalpi_scrape_runs (
         id, started_at, finished_at, sources_fetched, articles_scanned,
         candidates_inserted, duplicates_skipped, errors
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
      [
        id,
        run.startedAt || new Date().toISOString(),
        run.finishedAt || new Date().toISOString(),
        Number(run.sourcesFetched) || 0,
        Number(run.articlesScanned) || 0,
        Number(run.candidatesInserted) || 0,
        Number(run.duplicatesSkipped) || 0,
        JSON.stringify(Array.isArray(run.errors) ? run.errors : []),
      ],
    );
    return { ...run, id };
  }

  async listScrapeRuns(limit = 20) {
    await this.ensurePipelineTables();
    const result = await this.pool.query(
      `SELECT * FROM kalpi_scrape_runs ORDER BY started_at DESC LIMIT $1`,
      [Math.min(100, Math.max(1, Number(limit) || 20))],
    );
    return result.rows.map((row) => ({
      id: row.id,
      startedAt: iso(row.started_at),
      finishedAt: iso(row.finished_at),
      sourcesFetched: Number(row.sources_fetched) || 0,
      articlesScanned: Number(row.articles_scanned) || 0,
      candidatesInserted: Number(row.candidates_inserted) || 0,
      duplicatesSkipped: Number(row.duplicates_skipped) || 0,
      errors: Array.isArray(row.errors) ? row.errors : [],
    }));
  }

  async getStudioConfig() {
    const result = await this.pool.query("SELECT config FROM kalpi_studio_config WHERE id = 1");
    return result.rows[0]?.config || null;
  }

  async saveStudioConfig(config) {
    await this.pool.query(
      `INSERT INTO kalpi_studio_config (id, config, updated_at)
       VALUES (1, $1::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET config = EXCLUDED.config, updated_at = NOW()`,
      [JSON.stringify(config || {})],
    );
    return config;
  }

  async close() {
    await this.pool.end();
  }
}
