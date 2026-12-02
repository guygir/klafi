import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { slimPublicState } from "./slim-state.js";
import { guardPool, postgresPoolOptions } from "./postgres-pool.js";
import { newPublicBinderSlug } from "./public-binder.js";
import { applyVisitStreak, visitStreakExtras } from "./streak-calendar.js";
import { newReferralCode, normalizeInviteCode, referralStarGate } from "./referral.js";
import { studioUserAllowed } from "./studio-access.js";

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
let ready;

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

const SESSION_COOKIE = "klafi_session";
const SESSION_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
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

function sessionCookieHeader(token, request) {
  if (!token || !SESSION_TOKEN_RE.test(token)) return null;
  const proto = String(request?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const host = String(request?.headers?.host || "").toLowerCase();
  const isLocal = host.startsWith("127.0.0.1") || host.startsWith("localhost");
  const secure = proto === "https" || (process.env.NODE_ENV === "production" && !isLocal);
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Max-Age=${SESSION_COOKIE_MAX_AGE}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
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

function getPool() {
  if (pool) return pool;
  if (!process.env.DATABASE_URL) return null;
  pool ??= guardPool(new Pool(postgresPoolOptions(process.env.DATABASE_URL, {
    ssl: process.env.DATABASE_SSL === "1",
  })));
  return pool;
}

/** Test seam: share one PGlite/Postgres client with the fat API. Not used in production. */
export function useSlimHomePool(injected) {
  pool = injected;
  ready = undefined;
}

async function ensureReady(db) {
  ready ??= db.query("SELECT 1 FROM kalpi_sessions LIMIT 0").catch(async (error) => {
    if (error.code !== "42P01") throw error;
    await db.query(`
      CREATE TABLE IF NOT EXISTS kalpi_sessions (
      token TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      avatar_id TEXT NOT NULL DEFAULT 'kid-boy',
      created_at TIMESTAMPTZ NOT NULL,
      next_daily_at TIMESTAMPTZ,
      dry_packs INTEGER NOT NULL DEFAULT 0,
      pack_count INTEGER NOT NULL DEFAULT 0,
      faction_id TEXT,
      trade_count INTEGER NOT NULL DEFAULT 0,
      idle_anchor_at TIMESTAMPTZ,
      next_idle_at TIMESTAMPTZ,
      idle_duplicate_streak INTEGER NOT NULL DEFAULT 0,
      idle_pull_count INTEGER NOT NULL DEFAULT 0,
      highest_rank INTEGER NOT NULL DEFAULT 1,
      quiz_won_day TEXT,
      extras JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS kalpi_inventory (
      session_token TEXT NOT NULL REFERENCES kalpi_sessions(token) ON DELETE CASCADE,
      card_id TEXT NOT NULL,
      copies INTEGER NOT NULL CHECK (copies > 0),
      PRIMARY KEY (session_token, card_id)
      )
    `);
  }).catch((error) => {
    ready = null;
    throw error;
  });
  await ready;
}

export function sessionFromHomeRow(row) {
  if (!row) return null;
  const extras = row.extras || {};
  return {
    displayName: row.display_name,
    avatarId: row.avatar_id,
    createdAt: row.created_at,
    highestRank: row.highest_rank,
    nextIdleAt: row.next_idle_at ? new Date(row.next_idle_at).toISOString() : null,
    idlePullCount: row.idle_pull_count ?? 0,
    inventory: row.inventory_state || {},
    unseenPulls: extras.unseenPulls || [],
    preparedPulls: extras.preparedPulls || [],
    pendingRankRewards: extras.pendingRankRewards || [],
    pendingTradeNotices: extras.pendingTradeNotices || [],
    season: extras.season || 1,
    seasonHistory: Array.isArray(extras.seasonHistory) ? extras.seasonHistory : [],
    favorites: extras.favorites || [],
    publicBinderSlug: extras.publicBinderSlug || null,
    factionId: row.faction_id || null,
    loginStreak: extras.loginStreak || 0,
    visitDay: extras.visitDay || null,
    visitDates: Array.isArray(extras.visitDates) ? extras.visitDates : [],
    visitStreak: extras.visitStreak || 0,
    bestVisitStreak: Math.max(Number(extras.bestVisitStreak) || 0, Number(extras.visitStreak) || 0),
    visitStreakClaims: extras.visitStreakClaims || [],
    visitDateClaims: extras.visitDateClaims || [],
    pendingStreakReward: extras.pendingStreakReward || null,
    streakCalendarAckDay: extras.streakCalendarAckDay || null,
    streakPrizeSkipped: Boolean(extras.streakPrizeSkipped),
    tradeUnlocked: Boolean(extras.tradeUnlocked),
    tradeBonusWeek: extras.tradeBonusWeek || null,
    claimedAchievementRewards: extras.claimedAchievementRewards || [],
    stateRevision: Number(extras.stateRevision) || 0,
    eventCounts: extras.eventCounts || {},
    referralCode: normalizeInviteCode(extras.referralCode),
    numberedByCard: row.numbered_state || {},
    numberedCopies: Array.isArray(row.numbered_copies) ? row.numbered_copies : [],
    acquiredAt: acquiredAtFromRow(row.acquired_state),
    lastAcquiredAt: acquiredAtFromRow(row.last_acquired_state),
    // Only calendar prizes (acquiredBy/pulledAt/seenAt), so the slim calendar knows what was opened.
    instances: Array.isArray(row.calendar_prizes) ? row.calendar_prizes : [],
  };
}

/** Earliest pulledAt/seenAt per owned card, as ISO strings (same shape as acquiredAtByCard). */
function acquiredAtFromRow(value) {
  const out = {};
  for (const [cardId, raw] of Object.entries(value || {})) {
    const ms = Date.parse(raw);
    if (cardId && Number.isFinite(ms)) out[cardId] = new Date(ms).toISOString();
  }
  return out;
}

export async function loadSession(db, token) {
  const sessionResult = await db.query(
    `SELECT
       session.*,
       COALESCE((
         SELECT jsonb_object_agg(inventory.card_id, inventory.copies)
         FROM kalpi_inventory AS inventory
         WHERE inventory.session_token = session.token
       ), '{}'::jsonb) AS inventory_state,
       COALESCE((
         SELECT jsonb_object_agg(numbered.card_id, numbered.copies)
         FROM (
           SELECT card_id, COUNT(*)::int AS copies
           FROM kalpi_instances
           WHERE session_token = session.token
             AND numbered_index > 0
             AND seen_at IS NOT NULL
           GROUP BY card_id
         ) AS numbered
       ), '{}'::jsonb) AS numbered_state,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'instanceId', numbered.instance_id,
           'cardId', numbered.card_id,
           'numberedIndex', numbered.numbered_index,
           'numberedOf', numbered.numbered_of,
           'finish', numbered.finish,
           'seenAt', numbered.seen_at
         ) ORDER BY numbered.pulled_at ASC)
         FROM kalpi_instances AS numbered
         WHERE numbered.session_token = session.token
           AND numbered.numbered_index > 0
           AND numbered.seen_at IS NOT NULL
       ), '[]'::jsonb) AS numbered_copies,
       COALESCE((
         SELECT jsonb_object_agg(acquired.card_id, acquired.first_at)
         FROM (
           SELECT instance.card_id, MIN(COALESCE(instance.pulled_at, instance.seen_at)) AS first_at
           FROM kalpi_instances AS instance
           JOIN kalpi_inventory AS owned
             ON owned.session_token = instance.session_token
            AND owned.card_id = instance.card_id
            AND owned.copies > 0
           WHERE instance.session_token = session.token
             AND COALESCE(instance.pulled_at, instance.seen_at) IS NOT NULL
           GROUP BY instance.card_id
         ) AS acquired
       ), '{}'::jsonb) AS acquired_state,
       COALESCE((
         SELECT jsonb_object_agg(latest.card_id, latest.last_at)
         FROM (
           -- חדש: latest copy received. Opened warehouse cards count from seen_at; copies still
           -- waiting in the warehouse (extras.unseenPulls) do not count.
           SELECT instance.card_id, MAX(COALESCE(instance.seen_at, instance.pulled_at)) AS last_at
           FROM kalpi_instances AS instance
           JOIN kalpi_inventory AS owned
             ON owned.session_token = instance.session_token
            AND owned.card_id = instance.card_id
            AND owned.copies > 0
           WHERE instance.session_token = session.token
             AND COALESCE(instance.seen_at, instance.pulled_at) IS NOT NULL
             AND NOT (COALESCE(session.extras->'unseenPulls', '[]'::jsonb) ? instance.instance_id)
           GROUP BY instance.card_id
         ) AS latest
       ), '{}'::jsonb) AS last_acquired_state,
       -- Calendar prizes only (streak-N, date-YYYY-MM-DD): the calendar needs their opened state.
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'acquiredBy', prize.acquired_by,
           'pulledAt', prize.pulled_at,
           'seenAt', prize.seen_at
         ) ORDER BY prize.pulled_at ASC)
         FROM kalpi_instances AS prize
         WHERE prize.session_token = session.token
           AND (prize.acquired_by LIKE 'streak-%' OR prize.acquired_by LIKE 'date-%')
       ), '[]'::jsonb) AS calendar_prizes
     FROM kalpi_sessions AS session
     WHERE session.token = $1`,
    [token],
  );
  return sessionFromHomeRow(sessionResult.rows[0]);
}

async function tokenForReferralCode(db, code) {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return null;
  const found = await db.query(
    `SELECT token FROM kalpi_sessions WHERE extras->>'referralCode' = $1 LIMIT 1`,
    [normalized],
  );
  return found.rows[0]?.token || null;
}

async function freshReferralCode(db) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = newReferralCode();
    if (!(await tokenForReferralCode(db, code))) return code;
  }
  return newReferralCode();
}

async function createSession(db, now, inviteCode) {
  const token = randomUUID();
  const createdAt = new Date(now).toISOString();
  const publicBinderSlug = newPublicBinderSlug();
  const referralCode = await freshReferralCode(db);
  const invitedBy = await tokenForReferralCode(db, inviteCode);
  const extras = {
    publicBinderSlug,
    referralCode,
    invitedBy: invitedBy && invitedBy !== token ? invitedBy : null,
    referralRewardedAt: null,
  };
  await db.query(
    `INSERT INTO kalpi_sessions (token, display_name, created_at, idle_anchor_at, extras)
     VALUES ($1,$2,$3,$3,$4::jsonb)`,
    [token, `שחקן ${token.slice(0, 4)}`, createdAt, JSON.stringify(extras)],
  );
  return {
    token,
    session: {
      displayName: `שחקן ${token.slice(0, 4)}`,
      avatarId: "kid-boy",
      createdAt,
      highestRank: 1,
      nextIdleAt: null,
      idlePullCount: 0,
      inventory: {},
      unseenPulls: [],
      preparedPulls: [],
      pendingRankRewards: [],
      pendingTradeNotices: [],
      favorites: [],
      publicBinderSlug,
      referralCode,
      factionId: null,
      loginStreak: 0,
      visitDay: null,
      visitDates: [],
      visitStreak: 0,
      visitStreakClaims: [],
      visitDateClaims: [],
      pendingStreakReward: null,
      streakCalendarAckDay: null,
      streakPrizeSkipped: false,
    },
  };
}

export async function handleSlimHome(request, response) {
  try {
    const db = getPool();
    if (!db) {
      json(response, 501, { error: "HOME_NEEDS_DATABASE" });
      return;
    }
    const [config] = await Promise.all([loadShell(), ensureReady(db)]);
    const requestUrl = new URL(request.url || "/", "http://localhost");
    let token = bearer(request);
    let session = token ? await loadSession(db, token) : null;
    if (!session) {
      ({ token, session } = await createSession(db, Date.now(), requestUrl.searchParams.get("invite") || requestUrl.searchParams.get("ref")));
    } else if (!session.publicBinderSlug) {
      session.publicBinderSlug = newPublicBinderSlug();
      await db.query(
        `UPDATE kalpi_sessions SET extras = COALESCE(extras, '{}'::jsonb) || $2::jsonb WHERE token = $1`,
        [token, JSON.stringify({ publicBinderSlug: session.publicBinderSlug })],
      );
    }
    if (session && !session.referralCode) {
      session.referralCode = await freshReferralCode(db);
      await db.query(
        `UPDATE kalpi_sessions SET extras = COALESCE(extras, '{}'::jsonb) || $2::jsonb, updated_at = NOW() WHERE token = $1`,
        [token, JSON.stringify({ referralCode: session.referralCode })],
      );
    }
    const visit = applyVisitStreak(session, Date.now());
    if (visit.stamped) {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const locked = await client.query(
          `SELECT extras FROM kalpi_sessions WHERE token = $1 FOR UPDATE`,
          [token],
        );
        if (locked.rows[0]) {
          const freshExtras = locked.rows[0].extras || {};
          const merged = {
            ...session,
            visitDay: freshExtras.visitDay || null,
            visitStreak: freshExtras.visitStreak || 0,
            bestVisitStreak: freshExtras.bestVisitStreak || 0,
            visitStreakClaims: freshExtras.visitStreakClaims || [],
            pendingStreakReward: freshExtras.pendingStreakReward || null,
            streakCalendarAckDay: freshExtras.streakCalendarAckDay || null,
            streakPrizeSkipped: Boolean(freshExtras.streakPrizeSkipped),
            stateRevision: Number(freshExtras.stateRevision) || 0,
          };
          const lockedVisit = applyVisitStreak(merged, Date.now());
          if (lockedVisit.stamped) {
            if (lockedVisit.reset) {
              // Credit any unopened previous-cycle streak rewards so Day 30->31 wrap never loses them.
              const abandoned = await client.query(
                `UPDATE kalpi_instances
                 SET seen_at = NOW()
                 WHERE session_token = $1
                   AND seen_at IS NULL
                   AND acquired_by ~ '^streak-[0-9]+$'
                 RETURNING card_id`,
                [token],
              );
              for (const row of abandoned.rows) {
                await client.query(
                  `INSERT INTO kalpi_inventory (session_token, card_id, copies)
                   VALUES ($1, $2, 1)
                   ON CONFLICT (session_token, card_id)
                   DO UPDATE SET copies = kalpi_inventory.copies + 1`,
                  [token, row.card_id],
                );
                session.inventory = session.inventory || {};
                session.inventory[row.card_id] = (Number(session.inventory[row.card_id]) || 0) + 1;
              }
            }
            merged.stateRevision = (Number(merged.stateRevision) || 0) + 1;
            await client.query(
              `UPDATE kalpi_sessions
               SET extras = COALESCE(extras, '{}'::jsonb) || $2::jsonb, updated_at = NOW()
               WHERE token = $1`,
              [token, JSON.stringify({ ...visitStreakExtras(merged), stateRevision: merged.stateRevision })],
            );
          }
          Object.assign(session, visitStreakExtras(merged), { stateRevision: merged.stateRevision });
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }
    const cookie = sessionCookieHeader(token, request);
    if (cookie) response.setHeader("Set-Cookie", cookie);
    json(response, 200, {
      token,
      state: slimPublicState(session, config),
      ...(studioUserAllowed(token) ? { studio: true } : {}),
    });
  } catch (error) {
    json(response, 500, { error: "SERVER_ERROR", detail: error.code || error.message });
  }
}

export async function handleSlimHealth(request, response) {
  try {
    const db = getPool();
    if (!db) {
      json(response, 200, { status: "ok", backend: "static" });
      return;
    }
    await db.query("SELECT 1");
    json(response, 200, { status: "ok", backend: "postgres" });
  } catch {
    json(response, 503, { status: "degraded", backend: "postgres" });
  }
}
