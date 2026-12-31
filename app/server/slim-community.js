import { currentSeasonId } from "../public/seasons.js";
import { UNLOCK_LEVEL } from "./progression.js";
import { bestLevelEver, seasonRankLevel } from "./session-season.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { collectionStars } from "./stars.js";
import { collectorBoardsBySeason, numberedTotal, takeCollectorBoard, takeNumberedBoard, takePrestigeBoard } from "./collector-board.js";
import { factionStandingsFromCollectors } from "./faction-standings.js";
import { guardPool, postgresPoolOptions } from "./postgres-pool.js";
import { openSpecialWindow } from "./special-window.js";
import { jerusalemDay, regularCopyCount, regularInventory } from "./numbered.js";
import { raceTargetForSavedFaction } from "./daily-race.js";
import { emptyTodayPulse } from "../public/today-pulse.js";
import { normalizeStoredTrade, publicTradeView } from "./trade-core.js";

const { Pool } = pg;
const SECURITY_HEADERS = Object.freeze({
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cache-control": "no-store",
  "content-type": "application/json; charset=utf-8",
});

let pool;
let shell;
let shellLoad;
let eventsCatalog;
let eventsLoad;

function stamp(response) {
  const requestId = response.getHeader("x-request-id") || randomUUID();
  response.setHeader("x-request-id", requestId);
  return requestId;
}

function json(response, status, value) {
  const requestId = stamp(response);
  const payload = status >= 500 && value && typeof value === "object"
    ? { ...value, requestId: value.requestId || requestId }
    : value;
  if (status >= 500) {
    console.error(JSON.stringify({
      level: "error",
      requestId,
      message: payload?.detail || payload?.error || "SERVER_ERROR",
    }));
  }
  response.writeHead(status, SECURITY_HEADERS);
  response.end(JSON.stringify(payload));
}

const SESSION_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readSessionCookie(request) {
  const raw = request.headers?.cookie;
  const header = Array.isArray(raw) ? raw.join("; ") : String(raw || "");
  if (!header) return null;
  const match = header.match(/(?:^|;\s*)klafi_session=([^;]+)/);
  if (!match?.[1]) return null;
  try {
    const value = decodeURIComponent(match[1]).trim();
    return SESSION_TOKEN_RE.test(value) ? value : null;
  } catch {
    return null;
  }
}

function bearer(request) {
  const match = request.headers.authorization?.match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? readSessionCookie(request);
}

async function loadShell() {
  if (shell) return shell;
  shellLoad ??= readFile(new URL("../public/shell.json", import.meta.url), "utf8")
    .then((text) => {
      shell = JSON.parse(text);
      return shell;
    })
    .finally(() => {
      shellLoad = null;
    });
  return shellLoad;
}

async function loadEvents() {
  if (eventsCatalog) return eventsCatalog;
  eventsLoad ??= readFile(new URL("../data/events.json", import.meta.url), "utf8")
    .then((text) => {
      eventsCatalog = JSON.parse(text);
      return eventsCatalog;
    })
    .catch(() => ({ events: [] }))
    .finally(() => {
      eventsLoad = null;
    });
  return eventsLoad;
}

function getPool() {
  if (pool) return pool;
  if (!process.env.DATABASE_URL) return null;
  pool ??= guardPool(new Pool(postgresPoolOptions(process.env.DATABASE_URL, {
    ssl: process.env.DATABASE_SSL === "1",
  })));
  return pool;
}

/** Test seam: share one PGlite/Postgres client with the fat API. Not used in production. */
export function useSlimCommunityPool(injected) {
  pool = injected;
}

export function slimDailyChallenge(config, now = Date.now(), factionId = null) {
  const partyIds = [...new Set((config?.gameConfig?.parties || []).map(({ id }) => id))].sort();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(now));
  const targetPartyId = raceTargetForSavedFaction(factionId, partyIds);
  const targetPartyNameHe = targetPartyId
    ? ((config?.gameConfig?.parties || []).find(({ id }) => id === targetPartyId)?.displayNameHe || targetPartyId)
    : null;
  return { day, targetPartyId, targetPartyNameHe, leaders: [] };
}

export function slimLeaderboards(config, collectors = [], factions = [], now = Date.now(), extras = {}) {
  return {
    collectors,
    collectorCount: extras.collectorCount ?? collectors.length,
    yourCollectorRank: extras.yourCollectorRank ?? collectors.find((entry) => entry.current)?.rank ?? null,
    collectorsBySeason: extras.collectorsBySeason || {},
    numberedCollectors: extras.numberedCollectors || [],
    numberedCollectorCount: extras.numberedCollectorCount ?? 0,
    yourNumberedRank: extras.yourNumberedRank ?? null,
    factions,
    dailyChallenge: slimDailyChallenge(config, now, extras.factionId || null),
    fixture: false,
    label: "Real activity in this local PoC",
  };
}

export function emptyCommunity(config, now = Date.now(), specialWindow = null) {
  return {
    trades: { trades: [], simulated: false },
    leaderboards: slimLeaderboards(config, [], [], now),
    activity: {
      counts: {},
      participatingSessions: 0,
      fixture: false,
      label: "Recorded PoC activity",
      todayPulse: emptyTodayPulse(now),
    },
    specialWindow,
  };
}

function iso(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function tradeFromSlimRow(row) {
  return normalizeStoredTrade({
    tradeId: row.trade_id,
    ownerToken: row.owner_token,
    offeredCardId: row.offered_card_id,
    wantedCardId: row.wanted_card_id,
    offeredMode: row.offered_mode,
    wantedMode: row.wanted_mode,
    offeredCardIds: row.offered_card_ids,
    wantedCardIds: row.wanted_card_ids,
    status: row.status,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    acceptedAt: iso(row.accepted_at),
    cancelledAt: iso(row.cancelled_at),
    acceptedBy: row.accepted_by,
  });
}

function ownerSessionFromOffered(trade, ownerHasOffered) {
  const inventory = {};
  for (const cardId of trade.offeredCardIds || []) {
    if (ownerHasOffered.has(`${trade.ownerToken}:${cardId}`)) inventory[cardId] = 1;
  }
  return { token: trade.ownerToken, inventory };
}

/** Fast /api/community row: side arrays plus reservation-aware acceptChoices. */
export function slimTradeView(row, {
  token,
  inventory = {},
  ownerHasOffered = new Set(),
  trades = [],
  at,
} = {}) {
  const trade = tradeFromSlimRow(row);
  const view = publicTradeView(trade, {
    token,
    ownerSession: ownerSessionFromOffered(trade, ownerHasOffered),
    viewerSession: token ? { token, inventory } : null,
    trades,
    at,
    regularCopyCountFn: regularCopyCount,
  });
  return {
    tradeId: view.tradeId,
    offeredCardId: view.offeredCardId,
    wantedCardId: view.wantedCardId,
    offeredMode: view.offeredMode,
    wantedMode: view.wantedMode,
    offeredCardIds: view.offeredCardIds,
    wantedCardIds: view.wantedCardIds,
    status: view.status,
    createdAt: view.createdAt,
    expiresAt: view.expiresAt,
    acceptedAt: view.acceptedAt,
    cancelledAt: view.cancelledAt,
    ownerLabel: row.owner_label || "שחקן קְלָפִי",
    ownedByCurrent: view.ownedByCurrent,
    acceptedByCurrent: view.acceptedByCurrent,
    canAccept: view.canAccept,
    acceptChoices: view.acceptChoices,
    needsAcceptChoice: view.needsAcceptChoice,
  };
}

/** Regular copies only (Guy's rule: a numbered copy is not a regular, tradeable copy). */
async function sessionInventory(db, token) {
  if (!token) return {};
  const [owned, numbered] = await Promise.all([
    db.query("SELECT card_id, copies FROM kalpi_inventory WHERE session_token = $1", [token]),
    db.query(
      `SELECT card_id, COUNT(*)::int AS copies FROM kalpi_instances
       WHERE session_token = $1 AND numbered_index > 0 AND seen_at IS NOT NULL
       GROUP BY card_id`,
      [token],
    ),
  ]);
  return regularInventory(
    Object.fromEntries(owned.rows.map((row) => [row.card_id, row.copies])),
    Object.fromEntries(numbered.rows.map((row) => [row.card_id, row.copies])),
  );
}

export async function listSlimCommunityTrades(db, token, now, { tradeUnlockLevel = UNLOCK_LEVEL } = {}) {
  await db.query(
    `UPDATE kalpi_trades SET status = 'expired'
     WHERE status = 'open' AND expires_at <= $1`,
    [new Date(now).toISOString()],
  );
  const inventory = await sessionInventory(db, token);
  const hiddenRow = await db.query(
    `SELECT COALESCE(extras->'hiddenTradeIds', '[]'::jsonb) AS ids
     FROM kalpi_sessions WHERE token = $1`,
    [token],
  );
  const hidden = new Set(Array.isArray(hiddenRow.rows[0]?.ids) ? hiddenRow.rows[0].ids : []);
  const viewerRow = token
    ? await db.query(`SELECT extras->>'tradeUnlocked' AS unlocked, highest_rank, extras->'seasonHistory' AS season_history, extras->'prestige' AS prestige
       FROM kalpi_sessions WHERE token = $1`, [token])
    : { rows: [] };
  const viewer = viewerRow.rows[0];
  const viewerUnlocked = viewer?.unlocked === "true"
    || bestLevelEver({ highestRank: viewer?.highest_rank, seasonHistory: viewer?.season_history, prestige: viewer?.prestige }) >= tradeUnlockLevel;
  const result = await db.query(
    `SELECT t.*, owner.display_name AS owner_label
     FROM kalpi_trades t
     JOIN kalpi_sessions owner ON owner.token = t.owner_token
     WHERE t.status = 'open' OR t.owner_token = $1 OR t.accepted_by = $1
     ORDER BY t.created_at DESC
     LIMIT 100`,
    [token],
  );
  const ownerHasOffered = new Set();
  if (result.rows.some((row) => row.status === "open" && row.owner_token !== token)) {
    const owners = await db.query(
      `SELECT inventory.session_token, inventory.card_id
       FROM kalpi_inventory AS inventory
       LEFT JOIN (
         SELECT session_token, card_id, COUNT(*)::int AS numbered
         FROM kalpi_instances
         WHERE numbered_index > 0 AND seen_at IS NOT NULL
         GROUP BY session_token, card_id
       ) AS numbered
         ON numbered.session_token = inventory.session_token
        AND numbered.card_id = inventory.card_id
       WHERE inventory.copies > COALESCE(numbered.numbered, 0)
         AND (inventory.session_token, inventory.card_id) IN (
           SELECT owner_token, card_id FROM (
             SELECT owner_token,
                    jsonb_array_elements_text(
                      CASE
                        WHEN jsonb_typeof(offered_card_ids) = 'array' AND jsonb_array_length(offered_card_ids) > 0
                          THEN offered_card_ids
                        ELSE jsonb_build_array(offered_card_id)
                      END
                    ) AS card_id
             FROM kalpi_trades
             WHERE status = 'open' AND owner_token <> $1
           ) AS offered
         )`,
      [token],
    );
    for (const row of owners.rows) ownerHasOffered.add(`${row.session_token}:${row.card_id}`);
  }
  const trades = result.rows.map(tradeFromSlimRow);
  const at = new Date(now).toISOString();
  return result.rows
    .filter((row) => row.owner_token === token || !hidden.has(row.trade_id))
    .map((row) => {
      const view = slimTradeView(row, { token, inventory, ownerHasOffered, trades, at });
      // Trading opens at 15 unique cards (or once unlocked): below it the board is view-only.
      return viewerUnlocked ? view : { ...view, canAccept: false };
    });
}

export async function collectorBoards(db, config, now, token) {
  const cardIndex = config.cardIndex || [];
  const [sessions, numbered] = await Promise.all([
    db.query(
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
    db.query(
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
        stars: collectionStars(inventory, cardIndex, numberedByToken.get(row.token) || {}, { unknown: "skip" }),
        numbered: numberedTotal(numberedByToken.get(row.token)),
        packs: row.idle_pull_count ?? row.pack_count,
        current: row.token === token,
        avatarId: row.avatar_id || "kid-boy",
        factionId: row.faction_id || null,
        loginStreak: row.login_streak || 0,
        visitStreak: row.visit_streak || 0,
        rankLevel: seasonRankLevel(row.highest_rank, row.season, currentSeasonId(now)),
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
  })), cardIndex, now);
  collectorsBySeason.prestige = takePrestigeBoard(allCollectors);
  const factions = factionStandingsFromCollectors(allCollectors);
  const viewerFaction = token
    ? sessions.rows.find((row) => row.token === token)?.faction_id || null
    : null;
  return slimLeaderboards(config, collectors, factions, now, {
    collectorCount,
    yourCollectorRank,
    collectorsBySeason,
    ...takeNumberedBoard(allCollectors),
    factionId: viewerFaction,
  });
}

async function todayPulse(db, now = Date.now()) {
  const day = jerusalemDay(now);
  try {
    const result = await db.query(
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

async function activitySummary(db) {
  const events = await db.query(
    "SELECT type, session_token FROM kalpi_events ORDER BY recorded_at DESC LIMIT 5000",
  );
  const counts = {};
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
    todayPulse: await todayPulse(db),
  };
}

export async function handleSlimCommunity(request, response) {
  try {
    const config = await loadShell();
    const token = bearer(request);
    const now = Date.now();
    const db = getPool();
    const events = await loadEvents();
    let eventClaims = {};
    if (db && token) {
      const extras = await db.query("SELECT extras FROM kalpi_sessions WHERE token = $1", [token]).catch(() => ({ rows: [] }));
      eventClaims = extras.rows[0]?.extras?.eventClaims || {};
    }
    const specialWindow = openSpecialWindow(events.events, now, { eventClaims });
    if (!db) {
      json(response, 200, emptyCommunity(config, now, specialWindow));
      return;
    }
    const [trades, leaderboards, activity] = await Promise.all([
      listSlimCommunityTrades(db, token, now).catch(() => []),
      collectorBoards(db, config, now, token).catch(() => slimLeaderboards(config, [], [], now)),
      activitySummary(db).catch(() => emptyCommunity(config, now).activity),
    ]);
    json(response, 200, {
      trades: { trades, simulated: false },
      leaderboards,
      activity,
      specialWindow,
    });
  } catch (error) {
    json(response, 500, { error: "SERVER_ERROR", detail: error.code || error.message });
  }
}
