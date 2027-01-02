import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { parseStudioUserIds, studioSecretPathEnabled, studioUserAllowed } from "./studio-access.js";
import path from "node:path";
import { CARD_HOLDER_SYNC_MS, JsonStore } from "./store.js";
import { PostgresStore } from "./postgres-store.js";
import { generateIdlePull, generatePack, rarityTier } from "./pack-engine.js";
import {
  cardPullOdds,
  isPackSetOpen,
  mergePackConfig,
  normalizePackConfig,
  packCardAllowed,
  rarityBucket,
  rarityOrderReport,
  resolvePackTable,
  setUnlockAt,
  validPackConfig,
} from "./pack-config.js";
import {
  catalogExtrasFromStudio,
  expandPublicCatalog,
  runtimeSpecialCard,
  runtimeWeeklyReleaseSet,
  runtimeWeeklySetCard,
} from "./public-catalog.js";
import { computeCoverageScore, normalizeSourceUrl, runDailyScrape } from "./pipeline/daily-scrape.js";
import {
  DEFAULT_STYLE_PRESET,
  buildCardArtReference,
  composeWeeklySet,
  normalizeStylePreset,
  validateSetForPublish,
} from "./pipeline/weekly-set.js";
import { generateCardArt, uploadCustomCardArt } from "./pipeline/image-gen.js";
import {
  applyLoginStreak,
  jerusalemDay,
  normalizeNumberedEvery,
  normalizeNumberedSets,
  drawNumberedIndex,
  heldNumberedCopies,
  numberedCopies,
  openNumberPool,
  progressionUnique,
  regularCopyCount,
  regularInventoryOf,
  rollNumberedStamp,
  stampEligible,
  stampFromGrant,
  stampKey,
  stampMax,
} from "./numbered.js";
import {
  applyVisitStreak,
  ackStreakCalendar,
  noteSkippedStreakPrize,
  calendarDay,
  currentRunStreakCards,
  dateAcquiredBy,
  dateClaimKey,
  bonusDayFor,
  datePrizeFor,
  ELECTION_DAY,
  publicStreakCalendar,
  streakAcquiredBy,
  streakRewardForDay,
  STREAK_STAR_TIERS,
} from "./streak-calendar.js";
import { LEAGUE_NAME_MAX, currentLeagueOf, publicLeague } from "./leagues.js";
import { qrSvg } from "./qr-svg.js";
import { eventClaimKey, eventClaimMode, eventReward, isEventClaimed, openSpecialWindow } from "./special-window.js";
import { requestOrigin, serveBinderShareLanding, servePlayerBinderShareLanding, serveShareLanding } from "./share-landing.js";
import { cardsForLevel, levelThresholds, normalizeThresholdOverrides, UNLOCK_LEVEL } from "./progression.js";
import { prestigeOf, rankNameAt } from "../public/ranks.js";
import { climbProgress, startPrestige, upgradePrestige } from "./prestige.js";
import { numberedHeldByCard } from "./stars.js";
import { createGithubBugFromBody } from "./github-bugs.js";
import {
  achievementRewardForTier,
  achievementState,
  collectionStarCount,
  expandAchievementCatalog,
  leagueAchievementMeasures,
  normalizeAchievementDefinition,
  pendingAchievementStamps,
  revokeUndeservedAchievements,
  stampAchievements,
  undeservedAchievementStamps,
} from "./achievements.js";
import { normalizePublicBinderSlug, publicBinderView } from "./public-binder.js";
import { ackTradeNotices, publicTradeNotices } from "./trade-notices.js";
import { acceptDialogCards } from "../public/trade-result.js";
import { PARTY_BALLOTS } from "../public/avatar-ballot.js";
import { normalizeNumberedCopiesByRarity } from "../public/numbered-copies.js";
import { currentSeasonId, isFinishedSet, isSetInRotation, publicSeasons, seasonOfCard } from "../public/seasons.js";
import { bestLevelEver, rollSessionSeason, seasonHighestRank, seasonHistoryOf } from "./session-season.js";
import { acquiredAtByCard, lastAcquiredAtByCard } from "../public/binder-order.js";
import { creditSeenInstances, grantedCopyCounts, keepRecentInstances } from "./inventory-credit.js";
import { publicPolls, validPollVote } from "./polls.js";
import { normalizeInviteCode, referralMarker, referralLevelGate } from "./referral.js";
import { RECYCLE_COPIES, plainCopyCount, spendPlainCopies } from "./recycle.js";
import {
  IDLE_BACKLOG_CAP,
  IDLE_INTERVAL_MS,
  IDLE_PACK_SIZE,
  IDLE_PACK_SLOTS,
  IDLE_STARTER_READY,
  applyIdleStarterReady,
  isIdleColdStart,
  publicIdleConfig,
  resumeIdleClockAfterCap,
} from "./idle-config.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const TRADE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RANK_TITLES = [
  "אזרח סקרן",
  "קורא כותרות",
  "מצביע מעורב",
  "פעיל שכונתי",
  "חבר סניף",
  "רכז שטח",
  "מנהל מטה",
  "יועץ פרלמנטרי",
  "חבר כנסת",
  "יו״ר ועדה",
  "סגן שר",
  "שר",
  "שר בכיר",
  "סגן רוה״מ",
  "ראש הממשלה",
];
const LEVEL_RATIOS = [0, 0.03, 0.07, 0.12, 0.18, 0.25, 0.33, 0.42, 0.52, 0.63, 0.74, 0.84, 0.92, 1];
const DEFAULT_REVEAL_TIMING = Object.freeze({
  quote: 200,
  party: 1100,
  name: 700,
  portrait: 1000,
});
const DEFAULT_VISUAL_CONFIG = Object.freeze({
  theme: "pack-v2",
  cardFrame: "tall-v2",
  density: "airy-v2",
  quoteReveal: "ink-v2",
});
const VISUAL_OPTIONS = Object.freeze({
  theme: new Set(["classic-v1", "pack-v2"]),
  cardFrame: new Set(["classic-v1", "tall-v2", "fullart-v1"]),
  density: new Set(["compact-v1", "airy-v2"]),
  quoteReveal: new Set(["fade-v1", "ink-v2"]),
});
const CLIENT_EVENTS = new Set([
  "back_completed",
  "binder_reached",
  "binder_one_column",
  "share_created",
  "source_opened",
  "referral_opened",
  "gift_preview_created",
]);
const MIME = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};
const SECURITY_HEADERS = Object.freeze({
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cross-origin-opener-policy": "same-origin",
});

function json(response, status, value, extraHeaders = {}) {
  const requestId = response.getHeader("x-request-id");
  const payload = status >= 500 && value && typeof value === "object"
    ? { ...value, requestId: value.requestId || requestId || undefined }
    : value;
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  response.end(JSON.stringify(payload));
}

const STATELESS_API_PATHS = new Set([
  "/api/health",
  "/api/warm",
  "/api/catalog",
  "/api/specials",
  "/api/editorial",
  "/api/studio/content",
  "/api/studio/daily-users",
  "/api/game-config",
  "/api/presentation/content",
  "/api/card-holders",
  "/api/bugs",
  "/api/studio/debug-pull",
]);

function secretsMatch(provided, expected) {
  if (!provided || !expected) return false;
  const left = Buffer.from(String(provided));
  const right = Buffer.from(String(expected));
  return left.length === right.length && timingSafeEqual(left, right);
}

export function publicPartyRegister(studioContent, cards = []) {
  if (studioContent?.parties?.length) {
    return studioContent.parties.map(({
      id,
      displayNameHe,
      displayNameEn,
      requestedLetters,
      finalLetters,
      letterStatus,
      filingStatus,
      asOfDate,
      pip,
      symbolCard,
    }) => ({
      id,
      displayNameHe,
      displayNameEn,
      requestedLetters: requestedLetters || [],
      finalLetters: finalLetters || null,
      letterStatus: letterStatus || null,
      filingStatus: filingStatus || null,
      asOfDate: asOfDate || null,
      pip,
      letterArt: symbolCard?.artKey || null,
      letterChip: PARTY_BALLOTS[id]?.chip || null,
    }));
  }
  const parties = new Map();
  for (const card of cards) {
    if (!card.set || card.set === "SYS" || String(card.set).startsWith("special-")) continue;
    if (parties.has(card.set)) continue;
    parties.set(card.set, {
      id: card.set,
      displayNameHe: card.setNameHe || card.set,
      displayNameEn: card.setName || card.set,
      requestedLetters: card.letters ? [card.letters] : [],
      pip: card.pip || null,
      letterChip: PARTY_BALLOTS[card.set]?.chip || null,
    });
  }
  return [...parties.values()];
}

async function readJsonFile(filePath, fallback) {
  if (!filePath) return fallback;
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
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

function setSessionCookie(response, token, request) {
  if (!token || !SESSION_TOKEN_RE.test(token)) return;
  const proto = String(request?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const host = String(request?.headers?.host || "").toLowerCase();
  const isLocal = host.startsWith("127.0.0.1") || host.startsWith("localhost");
  const secure = proto === "https" || (process.env.NODE_ENV === "production" && !isLocal);
  response.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Max-Age=${SESSION_COOKIE_MAX_AGE}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`,
  );
}

function bearer(request) {
  const match = request.headers.authorization?.match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? readSessionCookie(request);
}

function studioSecretFrom(request) {
  return request.headers["x-kalpi-studio"] || null;
}

function validReleaseSets(value) {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  return value.every((item) =>
    item
    && typeof item === "object"
    && typeof item.id === "string"
    && item.id.length > 0
    && item.id.length <= 80
    && (item.runtimeState === undefined || item.runtimeState === "active" || item.runtimeState === "held")
    && (item.runtimeAvailableFrom === undefined || item.runtimeAvailableFrom === null || typeof item.runtimeAvailableFrom === "string"));
}

function mergeReleaseSets(current = [], patch) {
  if (!Array.isArray(patch)) return current;
  const next = current.map((set) => ({ ...set }));
  const byId = new Map(next.map((set) => [set.id, set]));
  for (const item of patch) {
    const existing = byId.get(item.id);
    if (!existing) continue;
    if (item.runtimeState === "active" || item.runtimeState === "held") existing.runtimeState = item.runtimeState;
    if (item.runtimeAvailableFrom !== undefined) existing.runtimeAvailableFrom = item.runtimeAvailableFrom || null;
  }
  return next;
}

function isLoopbackRequest(request) {
  const address = request.socket?.remoteAddress || "";
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function normalizeRevealTiming(value = {}) {
  return Object.fromEntries(Object.entries(DEFAULT_REVEAL_TIMING).map(([key, fallback]) => {
    const candidate = Number(value[key]);
    return [key, Number.isFinite(candidate) ? Math.min(5000, Math.max(0, Math.round(candidate))) : fallback];
  }));
}

function validRevealTiming(value) {
  if (value === undefined) return true;
  return value
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(DEFAULT_REVEAL_TIMING).every((key) => (
      Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= 5000
    ));
}

function normalizeVisualConfig(value = {}) {
  return Object.fromEntries(Object.entries(DEFAULT_VISUAL_CONFIG).map(([key, fallback]) => (
    [key, VISUAL_OPTIONS[key].has(value[key]) ? value[key] : fallback]
  )));
}

function validVisualConfig(value) {
  return value === undefined || (
    value
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(value).every((key) => VISUAL_OPTIONS[key]?.has(value[key]))
  );
}

function validProgressionPatch(value) {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (value.releaseLevelIncrements !== undefined) {
    const increments = value.releaseLevelIncrements;
    if (!increments || typeof increments !== "object" || Array.isArray(increments)) return false;
    if (!Object.values(increments).every((item) => Number.isInteger(item) && item >= 0 && item <= 20)) return false;
  }
  if (value.thresholdExponent !== undefined) {
    const exponent = Number(value.thresholdExponent);
    if (!Number.isFinite(exponent) || exponent < 0.5 || exponent > 3) return false;
  }
  if (value.rankNames !== undefined) {
    if (!Array.isArray(value.rankNames) || value.rankNames.length < 2 || value.rankNames.length > 24) return false;
    if (!value.rankNames.every((name) => typeof name === "string" && name.trim().length >= 2 && name.trim().length <= 32)) {
      return false;
    }
  }
  if (value.grantLevelReward !== undefined && typeof value.grantLevelReward !== "boolean") return false;
  if (value.numberedSets !== undefined) {
    if (!Array.isArray(value.numberedSets) || value.numberedSets.length > 40) return false;
    if (!value.numberedSets.every((id) => typeof id === "string" && /^[a-z0-9-]{2,40}$/.test(id))) return false;
  }
  if (value.numberedCopiesByRarity !== undefined) {
    const table = value.numberedCopiesByRarity;
    if (!table || typeof table !== "object" || Array.isArray(table) || Object.keys(table).length > 40) return false;
  }
  if (value.numberedEvery !== undefined) {
    const every = Number(value.numberedEvery);
    if (!Number.isInteger(every) || every < 1 || every > 1000) return false;
  }
  if (value.reward !== undefined && (typeof value.reward !== "string" || value.reward.length > 80)) return false;
  return true;
}

function validAvatarUnlocks(value, catalog = []) {
  if (value === undefined) return true;
  if (!Array.isArray(value) || !value.length) return false;
  const known = new Set(catalog.map((avatar) => avatar.id));
  return value.every((item) => (
    item
    && known.has(item.id)
    && Number.isInteger(item.unlockLevel)
    && item.unlockLevel >= 1
    && item.unlockLevel <= 24
  ));
}

function normalizeDisplayName(value) {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (normalized.length < 2 || normalized.length > 24) return null;
  if (!/^[\p{L}\p{N} ._'״׳-]+$/u.test(normalized)) return null;
  return normalized;
}

const LEAGUE_ERROR_MESSAGES = {
  ALREADY_IN_LEAGUE: "אפשר להיות רק בליגה אחת. כדי לפתוח או להצטרף לליגה אחרת, קודם עזבו את הליגה שלכם.",
  LEAGUE_FULL: "הליגה מלאה — אפשר עד 32 שחקנים.",
  LEAGUE_NOT_FOUND: "הקוד לא נמצא.",
  NOT_IN_LEAGUE: "אתם כבר לא בליגה הזו.",
};

function leagueErrorStatus(error, fallback) {
  if (error === "UNAUTHORIZED") return 401;
  if (error === "ALREADY_IN_LEAGUE" || error === "LEAGUE_FULL") return 409;
  if (error === "LEAGUE_NOT_FOUND" || error === "NOT_IN_LEAGUE") return 404;
  return fallback;
}

function leagueErrorBody(error) {
  return LEAGUE_ERROR_MESSAGES[error] ? { error, message: LEAGUE_ERROR_MESSAGES[error] } : { error };
}

/** League name: normalized like a display name, truncated to LEAGUE_NAME_MAX code points. */
function normalizeLeagueName(value) {
  if (typeof value !== "string") return null;
  const collapsed = value.normalize("NFKC").trim().replace(/\s+/g, " ");
  return normalizeDisplayName(Array.from(collapsed).slice(0, LEAGUE_NAME_MAX).join("").trim());
}

function quoteDisplayNumber(member, card) {
  const rarityOffset = card.rarity.startsWith("Common") ? 0 : card.rarity.startsWith("Uncommon") ? 1 : 2;
  return 4 + ((member.slot - 1) * 3) + rarityOffset;
}

function releasedQuoteDisplayCode(studioContent, member, card) {
  const approved = member.quoteSlots.filter((candidate) =>
    candidate.publicationState === "approved" && candidate.quote?.displayText?.trim());
  const entryCard = approved.find((candidate) => candidate.rarity.startsWith("Common")) || approved[0];
  if (card.id !== entryCard?.id || ![1, 2].includes(member.slot)) return null;
  const index = studioContent.members.filter((candidate) => candidate.slot === member.slot).findIndex(({ id }) => id === member.id);
  if (index < 0) return null;
  return `${member.slot === 1 ? "ראש" : "משנה"}-${String(index + 1).padStart(2, "0")}`;
}

function runtimeCardFromStudio(party, member, card, releaseSets = [], releasedDisplayCode = null) {
  const letters = (party.finalLetters || party.requestedLetters || ["?"])[0];
  const quote = card.quote || {};
  const approved = member.quoteSlots.filter((candidate) =>
    candidate.publicationState === "approved" && candidate.quote?.displayText?.trim());
  const entryCard = approved.find((candidate) => candidate.rarity.startsWith("Common")) || approved[0];
  const isLeader = member.slot === 1 && card.id === entryCard?.id;
  const isSlotTwo = member.slot === 2 && card.id === entryCard?.id;
  const releaseSetId = isLeader ? "party-leaders" : isSlotTwo ? "party-slot-2" : "editorial-backlog";
  const release = releaseSets.find(({ id }) => id === releaseSetId);
  const activeForIdle = (isLeader || isSlotTwo) && (!release || release.runtimeState === "active");
  return {
    set: party.id,
    setName: party.displayNameEn,
    setNameHe: party.displayNameHe,
    letters,
    displayCode: releasedDisplayCode
      || `${letters}-${String(quoteDisplayNumber(member, card)).padStart(2, "0")}`,
    pip: party.pip,
    id: card.id,
    title: member.nameEn,
    titleHe: member.nameHe,
    hebrewTitle: member.nameHe,
    type: "Quote",
    typeHe: "ציטוט",
    rarity: card.pullRarity || card.rarity,
    subtitle: `מקום ${member.slot} · ${party.displayNameHe}`,
    subtitleHe: `מקום ${member.slot}`,
    body: quote.context || "",
    whyItMatters: card.editorial?.selectionRationale || "",
    source: quote.sourceTitle || quote.publisher || "",
    listSlot: member.slot,
    membershipNote: String(member.membershipNote || "").trim(),
    artKey: card.art?.artKey || null,
    releaseSetId,
    releaseOrder: isLeader ? 1 : isSlotTwo ? 2 : 90,
    releaseTier: isLeader || isSlotTwo ? "objective" : member.treatment === "critical" ? "critique" : "depth",
    releaseState: release?.runtimeState || (activeForIdle ? "active" : "held"),
    availableFrom: activeForIdle ? (release?.runtimeAvailableFrom || release?.plannedPublishAt || null) : null,
    idleEligible: activeForIdle,
    binderGroup: isLeader ? "leaders" : isSlotTwo ? "slot-2" : "people",
    subjectSet: null,
    walkout: {
      kind: "quote",
      text: quote.displayText || "",
      speaker: member.nameHe,
      date: quote.date || "",
      sourceId: card.id.toLowerCase(),
      sourceLabel: quote.sourceTitle || quote.publisher || "",
      sourceUrl: quote.sourceUrl || "",
      context: quote.context || "",
      quoteStatus: quote.status || "researching",
      selectionRationale: card.editorial?.selectionRationale || "",
      flavorDisclosure: card.editorial?.flavorDisclosure || "editorial-symbolism-not-evidence",
      releasePhase: member.treatment === "critical" ? "contrast" : "constructive",
      editorialRole: member.treatment,
      contentStatus: card.review?.contentStatus || card.publicationState || "researching",
    },
  };
}

async function readJson(request, maxBytes = 16_384) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > maxBytes) throw new Error("REQUEST_TOO_LARGE");
  }
  return body ? JSON.parse(body) : {};
}

function idempotencyKey(request) {
  const value = String(request.headers["x-idempotency-key"] || "");
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value) ? value : null;
}

async function writeJsonAtomic(filePath, value) {
  const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, filePath);
}

function publicAvatars(session, catalog = [], level = 1) {
  // Avatars unlock by the best level in any season, so a new season never locks one again.
  const currentLevel = bestLevelEver(session, level);
  return catalog.map((avatar) => ({
    ...avatar,
    unlocked: currentLevel >= (avatar.unlockLevel || 1),
    selected: session.avatarId === avatar.id,
  }));
}

/** Cards that count toward level right now: every released set of the current group, finished sets included. */
function levelCards(cards, current = Date.now()) {
  const season = currentSeasonId(current);
  return cards.filter((card) =>
    !card.eventOnly
    && card.idleEligible === true
    && seasonOfCard(card) === season
    && (!card.availableFrom || Date.parse(card.availableFrom) <= current));
}

/** Cards that can drop right now: the sets in rotation. A finished set never drops, anywhere. */
function droppableCards(cards, current = Date.now()) {
  return levelCards(cards, current).filter((card) => isSetInRotation(card.releaseSetId, current));
}

/** Player-facing pull instance, shared by real grants and the Studio debug pull. Pure. */
export function pullInstance(pull, { instanceId, pulledAt, isNew, acquiredBy, seenAt = null, stamp = null }) {
  return {
    instanceId,
    cardId: pull.cardId,
    finish: stamp ? "Holo" : pull.finish,
    pulledAt,
    isNew,
    acquiredBy,
    seenAt,
    ...(stamp ? { numberedIndex: stamp.index, numberedOf: stamp.of } : {}),
  };
}

/** Studio debug pull rarity: 1 Common, 2 Uncommon, 3 Rare, 4 numbered (Holo). null = pack odds. */
export const DEBUG_PULL_TIERS = Object.freeze({ 1: "Common", 2: "Uncommon", 3: "Rare", 4: "Holo" });

export function normalizeDebugRarity(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 4 ? n : undefined;
}


function progressionConfig(config = {}, activeReleaseIds = null) {
  const ranks = Array.isArray(config.rankNames) && config.rankNames.length >= 2
    ? config.rankNames
    : RANK_TITLES;
  const increments = config.releaseLevelIncrements && typeof config.releaseLevelIncrements === "object"
    ? config.releaseLevelIncrements
    : {};
  const totalLevels = Math.max(2, ranks.length);
  const exponent = Math.max(0.5, Math.min(3, Number(config.thresholdExponent) || 1.2));
  const ratios = Array.isArray(config.thresholdRatios) && config.thresholdRatios.length === totalLevels
    ? config.thresholdRatios
    : Array.from({ length: totalLevels }, (_, index) =>
      index === totalLevels - 1 ? 1 : Number((index / (totalLevels - 1)) ** exponent));
  return {
    ratios,
    ranks,
    totalLevels,
    campaignLevels: ranks.length,
    releaseLevelIncrements: increments,
    thresholdExponent: exponent,
    thresholdOverrides: normalizeThresholdOverrides(config.thresholdOverrides),
    reward: config.reward || "חבילת בונוס מיידית",
    rankNames: ranks,
    grantLevelReward: config.grantLevelReward !== false,
    numberedSets: normalizeNumberedSets(config.numberedSets),
    numberedEvery: normalizeNumberedEvery(config.numberedEvery),
    numberedCopiesByRarity: normalizeNumberedCopiesByRarity(config.numberedCopiesByRarity),
  };
}

export function progressionState(session, cards, config = {}, current = Date.now()) {
  const eligible = levelCards(cards, current);
  const eligibleIds = new Set(eligible.map(({ id }) => id));
  const unique = progressionUnique(session.inventory, numberedHeldByCard(session), (id) => eligibleIds.has(id));
  const activeReleaseIds = [...new Set(eligible.map(({ releaseSetId }) => releaseSetId).filter(Boolean))];
  const { ranks, totalLevels, campaignLevels, reward, thresholdOverrides } = progressionConfig(config, activeReleaseIds);
  const earned = Math.min(totalLevels, seasonHighestRank(session, currentSeasonId(current)));
  const thresholds = levelThresholds(eligible.length, totalLevels, thresholdOverrides);
  const prestige = prestigeOf(session);
  const climbed = climbProgress(session, session.inventory, numberedHeldByCard(session), (id) => eligibleIds.has(id));
  const computedLevel = eligible.length
    ? thresholds.reduce((result, threshold, index) => climbed >= threshold ? index + 1 : result, 1)
    : 1;
  const level = Math.max(computedLevel, earned);
  const start = thresholds[level - 1] ?? 0;
  const target = level < totalLevels ? thresholds[level] : thresholds[totalLevels - 1];
  return {
    level,
    totalLevels,
    campaignLevels,
    rank: rankNameAt(level, ranks),
    nextRank: level < totalLevels ? rankNameAt(level + 1, ranks) : null,
    unique,
    climbed,
    prestige: prestige.count,
    canPrestige: level >= totalLevels && !(session.pendingRankRewards || []).length,
    start,
    target,
    remaining: Math.max(0, target - climbed),
    percent: target ? Math.max(0, Math.min(100, Math.round((climbed / target) * 100))) : 100,
    reward,
    teaser: config.teaser || "האם תגיעו לדרגת ראש הממשלה?",
    pendingRewards: [...(session.pendingRankRewards || [])],
  };
}

/** Open for good from the unlock level. Reached levels count from any season, and from before a prestige. */
function tradeOpenFor(session, cards, config, current) {
  return Boolean(session.tradeUnlocked)
    || bestLevelEver(session, progressionState(session, cards, config, current).level) >= (config?.tradeUnlockLevel ?? UNLOCK_LEVEL);
}

function syncProgression(session, cards, config, current) {
  const progression = progressionState({ ...session, highestRank: 1 }, cards, config, current);
  if (bestLevelEver(session, progression.level) >= (config?.tradeUnlockLevel ?? UNLOCK_LEVEL)) session.tradeUnlocked = true;
  const previous = Math.max(1, session.highestRank || 1);
  if (progression.level > previous) {
    session.pendingRankRewards ??= [];
    session.claimedRankRewards ??= [];
    if (config.grantLevelReward !== false) {
      for (let rank = previous + 1; rank <= progression.level; rank += 1) {
        if (!session.claimedRankRewards.includes(rank) && !session.pendingRankRewards.includes(rank)) {
          session.pendingRankRewards.push(rank);
        }
      }
    }
    session.highestRank = progression.level;
  }
  return progressionState(session, cards, config, current);
}

function publicState(session, now, cards, config = {}) {
  const next = session.nextDailyAt ? Date.parse(session.nextDailyAt) : 0;
  const eligibleCards = levelCards(cards, now);
  return {
    displayName: session.displayName,
    createdAt: session.createdAt,
    nextDailyAt: session.nextDailyAt,
    packAvailable: !next || next <= now,
    dryPacks: session.dryPacks,
    packCount: session.packCount,
    inventory: session.inventory,
    acquiredAt: acquiredAtByCard(session.instances, session.inventory),
    lastAcquiredAt: lastAcquiredAtByCard(session.instances, session.inventory, session.unseenPulls || []),
    instances: session.instances,
    favorites: session.favorites ?? [],
    lastPack: (session.packs || []).at(-1) ?? null,
    ownedUnique: Object.keys(regularInventoryOf(session)).filter((id) => eligibleCards.some((card) => card.id === id)).length,
    ownedUniqueAll: Object.keys(regularInventoryOf(session)).length,
    starCount: collectionStarCount(session, cards),
    totalCards: eligibleCards.length,
    nextIdleAt: session.nextIdleAt,
    idleIntervalMs: IDLE_INTERVAL_MS,
    idleCapacity: IDLE_BACKLOG_CAP,
    idleStarterReady: IDLE_STARTER_READY,
    idlePackSize: IDLE_PACK_SIZE,
    unseenCount: session.unseenPulls?.length ?? 0,
    revision: Number(session.stateRevision) || 0,
    preparedPulls: session.preparedPulls ?? [],
    idlePullCount: session.idlePullCount ?? 0,
    factionId: session.factionId,
    binderSlug: session.publicBinderSlug || null,
    referralCode: session.referralCode || null,
    referralLevel: Number(config.referralLevel) || referralLevelGate({}),
    tradeCount: session.tradeCount,
    eventCounts: {
      source_opened: Number(session.eventCounts?.source_opened) || 0,
      share_created: Number(session.eventCounts?.share_created) || 0,
    },
    ...achievementState(session, cards, config.achievements),
    avatars: publicAvatars(session, config.avatars, progressionState(session, cards, config, now).level),
    avatarId: session.avatarId || "kid-boy",
    loginStreak: session.loginStreak || 0,
    loginDay: session.loginDay || null,
    visitStreak: session.visitStreak || 0,
    streakCalendar: publicStreakCalendar(session, { electionPreview: Boolean(config.electionPreview) }),
    numberedCopies: heldNumberedCopies(session),
    progression: progressionState(session, cards, config, now),
    quizAvailable: Boolean(config.quizEnabled)
      && Boolean(Object.keys(session.inventory || {}).length)
      && session.quizWonDay !== jerusalemDay(now),
    quizWonToday: Boolean(config.quizEnabled) && session.quizWonDay === jerusalemDay(now),
    tradeUnlocked: tradeOpenFor(session, cards, config, now),
    tradeUnlockLevel: config.tradeUnlockLevel ?? UNLOCK_LEVEL,
    tradeUnlockTarget: cardsForLevel(config.tradeUnlockLevel ?? UNLOCK_LEVEL, config.thresholdOverrides),
    maxActiveTrades: Math.max(1, Number(process.env.MAX_ACTIVE_TRADES) || 3),
    pendingTradeNotices: publicTradeNotices(session),
    season: publicSeasonState(session, now),
    now,
  };
}

function publicSeasonState(session, now) {
  return { ...publicSeasons(now), history: seasonHistoryOf(session) };
}

function filterPoolByExactRarity(pool, rarity) {
  if (rarity === "Rare") {
    const rares = pool.filter((card) => String(card.rarity || "").startsWith("Rare"));
    if (rares.length) return rares;
  }
  if (rarity === "Uncommon") {
    const uncommons = pool.filter((card) => String(card.rarity || "").startsWith("Uncommon"));
    if (uncommons.length) return uncommons;
  }
  if (rarity === "Common") {
    const commons = pool.filter((card) => String(card.rarity || "").startsWith("Common"));
    if (commons.length) return commons;
  }
  return pool;
}

function publicIdleState(session, now, cards, config = {}) {
  const eligibleCards = levelCards(cards, now);
  const eligibleIds = new Set(eligibleCards.map(({ id }) => id));
  const progression = progressionState(session, cards, config, now);
  return {
    displayName: session.displayName,
    avatarId: session.avatarId || "kid-boy",
    inventory: session.inventory,
    favorites: session.favorites ?? [],
    ownedUnique: Object.keys(regularInventoryOf(session)).filter((id) => eligibleIds.has(id)).length,
    totalCards: eligibleCards.length,
    nextIdleAt: session.nextIdleAt,
    idleIntervalMs: IDLE_INTERVAL_MS,
    idleCapacity: IDLE_BACKLOG_CAP,
    idleStarterReady: IDLE_STARTER_READY,
    idlePackSize: IDLE_PACK_SIZE,
    unseenCount: session.unseenPulls?.length ?? 0,
    revision: Number(session.stateRevision) || 0,
    preparedPulls: session.preparedPulls ?? [],
    idlePullCount: session.idlePullCount ?? 0,
    progression,
    avatars: publicAvatars(session, config.avatars, progression.level),
    loginStreak: session.loginStreak || 0,
    visitStreak: session.visitStreak || 0,
    streakCalendar: publicStreakCalendar(session, { electionPreview: Boolean(config.electionPreview) }),
    factionId: session.factionId || null,
    numberedCopies: heldNumberedCopies(session),
    // The binder's חדש/ישן sort reads this. Idle settle/seen replace the client state, so a
    // freshly revealed card (often from the newest set) must carry its date here too.
    acquiredAt: acquiredAtByCard(session.instances, session.inventory),
    lastAcquiredAt: lastAcquiredAtByCard(session.instances, session.inventory, session.unseenPulls || []),
    pendingTradeNotices: publicTradeNotices(session),
    // This state replaces the client's. Without the flag the client goes by today's level, which locks
    // the market after a prestige and for players who opened it on the older, shorter ladder.
    tradeUnlocked: tradeOpenFor(session, cards, config, now),
    season: publicSeasonState(session, now),
    now,
  };
}

function unitRandom(rng) {
  if (typeof rng === "function" && rng.length >= 1) return rng(1e9) / 1e9;
  const value = typeof rng === "function" ? rng() : Math.random();
  return Number.isFinite(value) ? value : Math.random();
}

function shuffleChoices(items, rng) {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(unitRandom(rng) * (index + 1));
    [next[index], next[swap]] = [next[swap], next[index]];
  }
  return next;
}

function quizChoices(correct, pool, rng) {
  const distractors = shuffleChoices(pool.filter((item) => item && item !== correct), rng).slice(0, 3);
  return shuffleChoices([correct, ...distractors], rng);
}

function buildOwnedCardQuiz(session, catalog, rng, nowMs) {
  const owned = catalog.filter((card) => session.inventory?.[card.id]);
  if (!owned.length) return null;
  const lastOwnedId = [...(session.instances || [])].reverse().find((instance) => session.inventory[instance.cardId])?.cardId;
  const card = catalog.find((item) => item.id === lastOwnedId) || owned.at(-1);
  const slotMatch = /^מקום\s+(\d+)$/.exec(String(card.subtitleHe || "").trim());
  const role = slotMatch ? `מקום ${slotMatch[1]}` : (card.subtitleHe || card.typeHe || card.type);
  const rolePrompt = slotMatch ? "איזה מקום ברשימה?" : "במה הקלף הזה עוסק?";
  const party = card.setNameHe || card.set;
  const rolePool = [...new Set(catalog.map((item) => {
    const subtitle = String(item.subtitleHe || "").trim();
    if (slotMatch) return /^מקום\s+\d+$/.test(subtitle) ? subtitle : "";
    return subtitle && !/^מקום\s+\d+$/.test(subtitle) ? subtitle : (item.typeHe || item.type);
  }).filter(Boolean))];
  const partyPool = [...new Set(catalog.map((item) => item.setNameHe || item.set).filter(Boolean))];
  const quizId = randomUUID();
  return {
    quizId,
    cardId: card.id,
    startedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + (5 * 60 * 1000)).toISOString(),
    answers: { role, list: party },
    public: {
      quizId,
      expiresAt: new Date(nowMs + (5 * 60 * 1000)).toISOString(),
      cardId: card.id,
      source: "owned-card",
      questions: [
        { id: "role", prompt: rolePrompt, options: quizChoices(role, rolePool, rng) },
        { id: "list", prompt: "באיזו רשימה?", options: quizChoices(party, partyPool, rng) },
      ],
    },
  };
}

async function serveFile(request, response, base, relativePath) {
  const root = path.resolve(base);
  const requested = path.resolve(root, relativePath);
  if (requested !== root && !requested.startsWith(`${root}${path.sep}`)) {
    json(response, 403, { error: "FORBIDDEN" });
    return;
  }

  try {
    const info = await stat(requested);
    if (!info.isFile()) throw Object.assign(new Error("Not a file"), { code: "ENOENT" });
    const content = await readFile(requested);
    const extension = path.extname(requested).toLowerCase();
    const revalidate = new Set([".html", ".css", ".js", ".json", ".mp4", ".webmanifest"]).has(extension);
    const headers = {
      ...SECURITY_HEADERS,
      "content-type": MIME[extension] ?? "application/octet-stream",
      "cache-control": revalidate ? "no-cache, must-revalidate" : "public, max-age=86400",
      "accept-ranges": "bytes",
    };
    const range = request.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) {
        response.writeHead(416, { ...headers, "content-range": `bytes */${content.length}` });
        response.end();
        return;
      }
      const suffixLength = match[1] ? null : Number(match[2]);
      const start = suffixLength === null
        ? Number(match[1])
        : Math.max(0, content.length - suffixLength);
      const requestedEnd = match[2] && suffixLength === null ? Number(match[2]) : content.length - 1;
      const end = Math.min(requestedEnd, content.length - 1);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= content.length) {
        response.writeHead(416, { ...headers, "content-range": `bytes */${content.length}` });
        response.end();
        return;
      }
      const partial = content.subarray(start, end + 1);
      response.writeHead(206, {
        ...headers,
        "content-range": `bytes ${start}-${end}/${content.length}`,
        "content-length": partial.length,
      });
      response.end(request.method === "HEAD" ? undefined : partial);
      return;
    }
    response.writeHead(200, { ...headers, "content-length": content.length });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    json(response, 404, { error: "NOT_FOUND" });
  }
}

export async function createKalpiApp({
  dataDir,
  publicDir,
  cardsPath,
  advocacyPath,
  sourcesPath,
  sequencesPath,
  samplesPath,
  demoPackPath,
  studioContentPath,
  candidateRosterPath = studioContentPath ? path.join(path.dirname(studioContentPath), "candidate-roster-26.json") : null,
  specialsPath,
  presentationContentPath,
  eventsPath,
  achievementsPath = eventsPath ? path.join(path.dirname(eventsPath), "achievements.json") : null,
  avatarsPath = eventsPath ? path.join(path.dirname(eventsPath), "avatars.json") : null,
  assetsDir,
  docsDir,
  databaseUrl,
  databaseSsl = false,
  debugEnabled = false,
  electionPreview = false,
  quizEnabled = false,
  tradeUnlockLevel = UNLOCK_LEVEL,
  maxActiveTrades = Math.max(1, Number(process.env.MAX_ACTIVE_TRADES) || 3),
  studioSecret = process.env.STUDIO_SECRET || null,
  studioSecretEnabled = studioSecretPathEnabled(),
  studioUserIds = process.env.STUDIO_USER_IDS,
  cronSecret = process.env.CRON_SECRET || null,
  pipelineFetch = fetch,
  pipelineEnv = process.env,
  now = () => Date.now(),
  numberedRandom = Math.random,
  rng = randomInt,
  holderWarm = false,
  holderSyncMs = CARD_HOLDER_SYNC_MS,
  store: providedStore = null,
  testHooks = {},
} = {}) {
  const cards = JSON.parse(await readFile(cardsPath, "utf8"));
  const advocacy = JSON.parse(await readFile(advocacyPath, "utf8"));
  const sources = await readJsonFile(sourcesPath, []);
  const sequences = await readJsonFile(sequencesPath, []);
  const samples = await readJsonFile(samplesPath, []);
  const demoPack = await readJsonFile(demoPackPath, null);
  let studioContent = await readJsonFile(studioContentPath, null);
  const studioUserHashes = parseStudioUserIds(studioUserIds);
  const candidateRoster = await readJsonFile(candidateRosterPath, null);
  // Post-election scrape roster (Studio2 Step 1): every candidate of Klafi's 14
  // game parties from the official CEC roster (app/data/candidate-roster-26.json),
  // each with real placement + elected flag. Curated game names win where we
  // have them (CEC names are surname-first). The LLM prompt only lists the
  // elected + party leaders (compact); the server validates against everyone.
  const pipelineRoster = (() => {
    if (!candidateRoster?.parties?.length) return null;
    const curated = new Map((studioContent?.members || []).map((m) => [`${m.partyId}:${m.slot}`, m]));
    const members = [];
    const promptMembers = [];
    for (const party of candidateRoster.parties) {
      if (!party.gamePartyId) continue;
      for (const cand of party.candidates || []) {
        const cur = curated.get(`${party.gamePartyId}:${cand.rank}`);
        const member = {
          id: `${party.gamePartyId}-C${String(cand.rank).padStart(3, "0")}`,
          nameHe: cur?.nameHe || cand.nameHe,
          nameEn: cur?.nameEn || "",
          partyId: party.gamePartyId,
          rank: cand.rank,
          elected: Boolean(cand.elected),
        };
        members.push(member);
        if (cand.elected || cand.rank === 1) promptMembers.push(member);
      }
    }
    return members.length ? { parties: studioContent?.parties || [], members, promptMembers } : null;
  })();
  const specials = await readJsonFile(specialsPath, { sets: [] });
  const set5 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set5-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  const set6 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set6-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  const set7 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set7-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  const set8 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set8-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  const set9 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set9-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  const set10 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set10-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  const set11 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set11-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  const set12 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set12-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  const set13 = docsDir
    ? await readJsonFile(path.join(docsDir, "intake/research/set13-wip-pool.json"), { candidates: [] })
    : { candidates: [] };
  let presentationContent = presentationContentPath
    ? JSON.parse(await readFile(presentationContentPath, "utf8"))
    : { schemaVersion: 1, deckId: "poc-response", updatedAt: null, fields: {} };
  const events = eventsPath ? JSON.parse(await readFile(eventsPath, "utf8")) : { events: [] };
  let achievementCatalog = achievementsPath ? JSON.parse(await readFile(achievementsPath, "utf8")) : { achievements: [] };
  let avatarCatalog = avatarsPath ? JSON.parse(await readFile(avatarsPath, "utf8")) : { avatars: [] };
  const catalogExtras = catalogExtrasFromStudio(studioContent, set5, set6, set7, set8, set9, set10, set11, set12, set13);
  const baseAllCards = expandPublicCatalog(cards, specials, catalogExtras);
  const allCards = [...baseAllCards];
  const cardsById = new Map(allCards.map((card) => [card.id, card]));
  const partyIds = new Set(cards.filter(({ set }) => set !== "SYS").map(({ set }) => set));
  // Quiz questions ask "which list?", so only party-aligned cards qualify, but from the
  // full pullable catalog (Studio sets such as set-5 included), never the party-only cards.json.
  const quizCatalog = () => allCards.filter((card) => partyIds.has(card.set) && !card.eventOnly);
  if (studioContent) {
    studioContent.gameConfig = {
      ...studioContent.gameConfig,
      revealTiming: normalizeRevealTiming(studioContent.gameConfig?.revealTiming),
      visual: normalizeVisualConfig(studioContent.gameConfig?.visual),
      pack: normalizePackConfig(studioContent.gameConfig?.pack),
    };
  }

  function publishStudioCard(member, card) {
    const party = studioContent.parties.find(({ id }) => id === member.partyId);
    if (!party) throw new Error(`Studio member references missing party: ${member.partyId}`);
    const existing = cardsById.get(card.id);
    const populated = Boolean(card.quote?.displayText?.trim());
    if (!populated) {
      if (existing && !existing.eventOnly) {
        cards.splice(cards.indexOf(existing), 1);
        allCards.splice(allCards.indexOf(existing), 1);
        cardsById.delete(card.id);
      }
      return null;
    }
    const published = runtimeCardFromStudio(
      party,
      member,
      card,
      studioContent.gameConfig?.releaseSets,
      releasedQuoteDisplayCode(studioContent, member, card),
    );
    if (existing) Object.assign(existing, published);
    else {
      cards.push(published);
      allCards.push(published);
      cardsById.set(published.id, published);
    }
    return existing || published;
  }

  if (demoPack) {
    const tiers = { Common: 0, Uncommon: 0, Rare: 0 };
    for (const configured of demoPack.cards) {
      const card = cardsById.get(configured.cardId);
      if (!card) throw new Error(`Demo pack references missing card: ${configured.cardId}`);
      tiers[rarityTier(card)] += 1;
    }
    if (demoPack.cards.length !== 6 || tiers.Common !== 3 || tiers.Uncommon !== 2 || tiers.Rare !== 1) {
      throw new Error("Demo pack must preserve the 3C / 2U / 1R composition");
    }
  }
  const store = providedStore || (databaseUrl
    ? new PostgresStore(databaseUrl, { ssl: databaseSsl, now, numberedRandom })
    : new JsonStore(path.join(dataDir, "state.json"), { now, numberedRandom }));
  const initialized = await store.init();
  const studioOverlay = initialized && Object.hasOwn(initialized, "studioConfig")
    ? initialized.studioConfig
    : await store.getStudioConfig();
  if (studioContent && studioOverlay?.gameConfig) {
    studioContent.gameConfig = {
      ...studioContent.gameConfig,
      ...studioOverlay.gameConfig,
      revealTiming: normalizeRevealTiming(studioOverlay.gameConfig.revealTiming || studioContent.gameConfig.revealTiming),
      visual: normalizeVisualConfig(studioOverlay.gameConfig.visual || studioContent.gameConfig.visual),
      progression: {
        ...studioContent.gameConfig.progression,
        ...studioOverlay.gameConfig.progression,
        // Not editable in the Studio: a saved copy is only an older ladder.
        thresholdOverrides: studioContent.gameConfig.progression?.thresholdOverrides,
      },
      // A saved overlay predates sets shipped after it: keep the shipped list, apply the saved state.
      releaseSets: mergeReleaseSets(studioContent.gameConfig.releaseSets || [], studioOverlay.gameConfig.releaseSets),
      pack: mergePackConfig(studioContent.gameConfig.pack, studioOverlay.gameConfig.pack),
    };
  }
  if (studioOverlay?.avatars?.length) {
    const unlocks = new Map(studioOverlay.avatars.map((avatar) => [avatar.id, avatar.unlockLevel]));
    avatarCatalog = {
      ...avatarCatalog,
      avatars: (avatarCatalog.avatars || []).map((avatar) => (
        unlocks.has(avatar.id) ? { ...avatar, unlockLevel: unlocks.get(avatar.id) } : avatar
      )),
    };
  }
  function cardIsPackPullable(card, currentMs = now()) {
    if (!card) return false;
    const pack = normalizePackConfig(studioContent?.gameConfig?.pack);
    const releaseSets = studioContent?.gameConfig?.releaseSets || [];
    const release = releaseSets.find((set) => set.id === card.releaseSetId) || null;
    const packSet = pack.sets.find((set) => set.id === card.releaseSetId) || null;
    // Sets outside the pack table (legacy foundations/symbols) are not this guard's job.
    // A configured set must be open and actually pullable: held, weight 0, or locked out.
    if (!packSet) return true;
    return isPackSetOpen(packSet, release, currentMs) && packCardAllowed(card, packSet);
  }
  const baseReleaseSets = structuredClone(studioContent?.gameConfig?.releaseSets || []);
  let dynamicWeeklySets = [];

  function applyReleaseSets() {
    const sets = studioContent?.gameConfig?.releaseSets || [];
    const pack = normalizePackConfig(studioContent?.gameConfig?.pack);
    const byId = new Map(sets.map((set) => [set.id, set]));
    const packById = new Map(pack.sets.map((set) => [set.id, set]));
    for (const card of allCards) {
      const release = byId.get(card.releaseSetId);
      const packSet = packById.get(card.releaseSetId);
      if (release) card.releaseState = release.runtimeState;
      if (packSet) card.availableFrom = setUnlockAt(release);
      const configured = Boolean(packSet && packSet.weight > 0 && release?.runtimeState !== "held");
      card.idleEligible = Boolean(configured && packCardAllowed(card, packSet) && rarityBucket(card));
    }
  }

  async function refreshDynamicCatalog() {
    if (typeof store.listWeeklySets !== "function") {
      applyReleaseSets();
      return;
    }
    try {
      dynamicWeeklySets = await store.listWeeklySets({ status: "published" });
    } catch {
      dynamicWeeklySets = [];
    }
    const dynamicCards = [];
    const dynamicReleases = [];
    const dynamicPackSets = [];
    for (const weeklySet of dynamicWeeklySets) {
      dynamicReleases.push(runtimeWeeklyReleaseSet(weeklySet));
      dynamicPackSets.push({
        id: weeklySet.id,
        weight: Number(weeklySet.packWeight) || 30,
        includeEventCards: false,
        rarities: weeklySet.rarities || { Common: 50, Uncommon: 32, Rare: 18 },
      });
      for (const card of weeklySet.cards || []) {
        dynamicCards.push(runtimeWeeklySetCard(card, weeklySet, catalogExtras));
      }
    }
    allCards.splice(0, allCards.length, ...baseAllCards, ...dynamicCards);
    cardsById.clear();
    for (const card of allCards) cardsById.set(card.id, card);
    if (studioContent?.gameConfig) {
      const baseIds = new Set(baseReleaseSets.map((s) => s.id));
      const preservedStatic = (studioContent.gameConfig.releaseSets || []).filter((s) => baseIds.has(s.id));
      studioContent.gameConfig.releaseSets = [
        ...(preservedStatic.length ? preservedStatic : baseReleaseSets),
        ...dynamicReleases,
      ];
      const staticPackSets = (studioContent.gameConfig.pack?.sets || []).filter((s) => !String(s.id).startsWith("week-"));
      studioContent.gameConfig.pack = normalizePackConfig({
        ...studioContent.gameConfig.pack,
        sets: [...staticPackSets, ...dynamicPackSets],
      });
    }
    applyReleaseSets();
  }

  await refreshDynamicCatalog();
  // Players see the expanded catalog (one set-complete badge per pullable set, from allCards, the
  // same full list the leaderboards score). Studio still edits the raw rows.
  const playerAchievements = () => expandAchievementCatalog(
    achievementCatalog.achievements || [],
    allCards,
    studioContent?.gameConfig?.releaseSets || [],
    now(),
  );
  const runtimeProgression = () => ({
    ...studioContent?.gameConfig?.progression,
    achievements: playerAchievements(),
    avatars: avatarCatalog.avatars || [],
    quizEnabled,
    referralLevel: referralLevelGate(studioContent?.gameConfig),
    tradeUnlockLevel,
  });
  const stateFor = (session) => publicState(session, now(), allCards, { ...runtimeProgression(), electionPreview });
  /**
   * Stamps newly earned achievements into the session so they stay earned (streaks reset, trades
   * move cards, league membership changes). Writes only when something is new. Not for use inside a
   * store lock.
   */
  async function stampEarnedAchievements(token, extra = {}) {
    const session = store.getSession(token);
    const catalog = playerAchievements();
    if (!session) return [];
    if (!pendingAchievementStamps(session, allCards, catalog, extra).length
      && !undeservedAchievementStamps(session, allCards, catalog).length) return [];
    return (await store.withSession(token, (current) => stampAchievements(current, allCards, catalog, now(), extra))) || [];
  }
  // Every session write also stamps newly earned achievements, in the same write (one revision).
  // GET /api/state stays a read. First enter of a Jerusalem day on /api/home and /api/bootstrap
  // stamps the visit calendar (and may grant a streak reward) — that is a write on purpose.
  // Looked up on the prototype at call time, so instrumentation of the store class still sees it.
  const storeProto = Object.getPrototypeOf(store);
  store.withSession = (token, mutator) => storeProto.withSession.call(store, token, async (current) => {
    // A new season restarts level before anything in this write can raise it.
    if (current) {
      rollSessionSeason(current, currentSeasonId(now()), now());
      upgradePrestige(current);
    }
    const result = await mutator(current);
    // A stamp earned only by counting a numbered copy as a regular one is removed in the same write.
    revokeUndeservedAchievements(current, allCards, playerAchievements());
    stampAchievements(current, allCards, playerAchievements(), now());
    return result;
  });
  /** For write routes whose store call skips withSession (faction, trades): stamp, then state. */
  async function stateForToken(token) {
    await stampEarnedAchievements(token);
    return stateFor(store.getSession(token));
  }

  /**
   * One inviter, many invitees. Each invitee stores invitedBy.
   * The pack is claimed from the referrals list, once, after the invitee reaches the gate level.
   * Nothing is dropped into the waiting queue.
   */
  function referralProgress(invitee) {
    const { level, climbed } = progressionState(invitee, allCards, studioContent?.gameConfig?.progression, now());
    return { level: bestLevelEver(invitee, level), cards: climbed };
  }

  async function listReferralRows(inviterToken) {
    const gate = referralLevelGate(studioContent?.gameConfig);
    const invited = store.listInvitedSummaries
      ? await store.listInvitedSummaries(inviterToken)
      : await store.listInvited(inviterToken);
    return invited
      .filter((session) => session?.referralCode && session.invitedBy === inviterToken)
      .map((session) => {
        const progress = referralProgress(session);
        const claimed = Boolean(session.referralRewardedAt);
        return {
          code: session.referralCode,
          name: session.displayName || "שחקן",
          ...progress,
          ready: progress.level >= gate && !claimed,
          claimed,
        };
      })
      .sort((left, right) => Number(right.ready) - Number(left.ready) || right.cards - left.cards || left.name.localeCompare(right.name, "he"));
  }

  async function claimReferral(inviterToken, code, { failAfterGrant = false } = {}) {
    const normalized = normalizeInviteCode(code);
    if (!normalized) return { status: 400, body: { error: "INVALID_INVITE" } };
    const inviteeToken = await store.tokenForReferralCode(normalized);
    if (!inviteeToken || inviteeToken === inviterToken) {
      return { status: 404, body: { error: "REFERRAL_NOT_FOUND" } };
    }
    await store.hydrateSession(inviteeToken);
    await store.hydrateSession(inviterToken);
    const gate = referralLevelGate(studioContent?.gameConfig);
    const marker = referralMarker(normalized);
    if (!marker) return { status: 400, body: { error: "INVALID_INVITE" } };
    // Pack + claimed flag commit together. A retry after a failed persist grants once;
    // a retry after a successful grant returns the same copy instead of 409.
    let rewardCards = [];
    let responseBody = null;
    const outcome = await store.withSession(inviteeToken, async (invitee) => {
      if (invitee.invitedBy !== inviterToken) return "missing";
      const { level } = referralProgress(invitee);
      const granted = await store.withSession(inviterToken, async (inviter) => {
        const existing = (inviter.instances || []).filter((item) => item?.acquiredBy === marker);
        let cards = existing;
        if (!cards.length) {
          if (!invitee.referralRewardedAt && level < gate) return "early";
          const pool = droppableCards(allCards, now());
          if (!pool.length) return "empty";
          const pulledAt = new Date(now()).toISOString();
          // Same as grantReward: unseen, not warehoused. Credit happens on this
          // open, the way /api/streak/open credits a calendar pack.
          cards = await grantPrizePack(inviter, pool, { acquiredBy: marker, pulledAt, warehouse: false });
        }
        ensureReferralPack(inviter, cards);
        if (creditPrize(inviter, cards)) {
          syncProgression(inviter, allCards, studioContent?.gameConfig?.progression, now());
        }
        rewardCards = cards;
        if (!existing.length) {
          if (failAfterGrant) throw new Error("DEBUG_REFERRAL_GRANT_FAIL");
          if (typeof testHooks.beforeReferralCommit === "function") {
            await testHooks.beforeReferralCommit({ inviter, invitee, instance: cards[0] });
          }
        }
        return existing.length ? "exists" : "granted";
      });
      if (granted !== "granted" && granted !== "exists") return granted;
      if (!invitee.referralRewardedAt) {
        invitee.referralRewardedAt = new Date(now()).toISOString();
      }
      // Keep this body small: a full publicState after persist is how a 10s
      // function times out (504) with the pack already written.
      responseBody = {
        claimed: true,
        mode: "referral",
        packId: rewardCards.length ? `referral-${rewardCards[0].instanceId}` : `referral-${normalized}`,
        cards: rewardCards,
        referrals: [{
          code: normalized,
          name: invitee.displayName || "שחקן",
          ...referralProgress(invitee),
          ready: false,
          claimed: true,
        }],
      };
      return granted;
    });
    if (outcome === "missing" || outcome == null) return { status: 404, body: { error: "REFERRAL_NOT_FOUND" } };
    if (outcome === "early") return { status: 409, body: { error: "REFERRAL_NOT_READY" } };
    if (outcome === "empty") return { status: 503, body: { error: "NO_ACTIVE_RELEASE" } };
    return { status: 200, body: responseBody };
  }

  function ensureReferralPack(session, cards) {
    const [instance] = cards;
    if (!instance) return;
    const packId = `referral-${instance.instanceId}`;
    session.packs ??= [];
    if (session.packs.some((pack) => pack?.packId === packId)) return;
    session.packs.push({
      packId,
      mode: "referral",
      pulledAt: instance.pulledAt || new Date(now()).toISOString(),
      nextDailyAt: null,
      cards,
    });
    session.packs = session.packs.slice(-100);
  }

  function publicGameConfig() {
    const pack = normalizePackConfig(studioContent?.gameConfig?.pack);
    const releaseSets = studioContent?.gameConfig?.releaseSets || [];
    const current = resolvePackTable({
      pack,
      releaseSets,
      cards: allCards,
      now: now(),
    });
    return {
      revealTiming: normalizeRevealTiming(studioContent?.gameConfig?.revealTiming),
      visual: normalizeVisualConfig(studioContent?.gameConfig?.visual),
      progression: progressionConfig(studioContent?.gameConfig?.progression),
      idle: publicIdleConfig(),
      releaseSets,
      pack: {
        ...pack,
        current: {
          ...current,
          rarityOrder: rarityOrderReport(cardPullOdds({
            pack,
            releaseSets,
            cards: allCards,
            now: now(),
          })),
        },
      },
      parties: publicPartyRegister(studioContent, cards),
      referral: { level: referralLevelGate(studioContent?.gameConfig) },
      achievements: achievementCatalog.achievements || [],
      avatars: avatarCatalog.avatars || [],
    };
  }

  function idlePullOptions(pool, inventory, duplicateStreak, { at = now(), rarities = null } = {}) {
    return {
      cards: pool,
      inventory,
      duplicateStreak,
      pack: studioContent?.gameConfig?.pack,
      releaseSets: studioContent?.gameConfig?.releaseSets,
      now: at,
      rng,
      rarities,
    };
  }

  function publicEditorial(debugRequest) {
    return {
      advocacy,
      sources: debugRequest ? sources : [],
      sequences: debugRequest ? sequences : [],
      samples: debugRequest ? samples : [],
      debugEnabled: debugRequest,
    };
  }

  function publicEvents(session, current = now()) {
    return events.events.map((event) => ({
      ...event,
      reward: eventReward(event),
      claim: eventClaimMode(event),
      active: event.status !== "blocked"
        && Date.parse(event.opensAt) <= current
        && current <= Date.parse(event.closesAt),
      claimedToday: isEventClaimed(event, session.eventClaims, current),
      cards: (event.cardIds || []).map((id) => cardsById.get(id)).filter(Boolean),
    }));
  }

  /**
   * Pull-reward event (e.g. launch week): one ready pack added to the player's warehouse queue.
   * Server-authoritative: window checked by the caller; here the claim, the ready-pull cap and the
   * grant happen inside one withSession (row-locked on Postgres). Settles idle first so the cap sees
   * every pull that is already due. At the cap nothing is granted and nothing is marked claimed.
   */
  async function claimEventPull(token, event) {
    const currentMs = now();
    const pool = droppableCards(allCards, currentMs);
    if (!pool.length) return { status: 409, body: { error: "NO_ACTIVE_RELEASE" } };
    // One transaction (one row lock) for settle + claim: on Postgres each withSession is its own
    // BEGIN / SELECT … FOR UPDATE / UPDATE / COMMIT, and the DB round trips dominate this route.
    // Already claimed: answer from the session this request already loaded (auth gate), no lock needed.
    const outcome = isEventClaimed(event, store.getSession(token)?.eventClaims, currentMs)
      ? { status: 409, error: "EVENT_ALREADY_CLAIMED" }
      : await store.withSession(token, async (current) => {
        current.eventClaims ??= {};
        current.unseenPulls ??= [];
        const key = eventClaimKey(event, currentMs);
        if (current.eventClaims[event.id]?.[key]) return { status: 409, error: "EVENT_ALREADY_CLAIMED" };
        // Settle first so the cap sees every pull that is already due.
        await settleIdleSession(current, currentMs, pool);
        if (current.unseenPulls.length >= IDLE_BACKLOG_CAP) return { status: 409, error: "PULL_CAP_REACHED" };
        const pulledAt = new Date(currentMs).toISOString();
        const cards = await grantPrizePack(current, pool, { acquiredBy: "event-pull", pulledAt });
        const [instance] = cards;
        current.packs ??= [];
        current.packs.push({
          packId: `event-${event.id}-${instance.instanceId}`,
          mode: "event-pull",
          pulledAt,
          nextDailyAt: null,
          cards,
        });
        current.packs = current.packs.slice(-100);
        current.eventClaims[event.id] ??= {};
        current.eventClaims[event.id][key] = { instanceId: instance.instanceId, claimedAt: pulledAt };
        return { status: 201, grantedId: instance.instanceId };
      });
    if (!outcome) return { status: 401, body: { error: "INVALID_SESSION" } };
    const session = store.getSession(token);
    const instancesById = new Map(session.instances.map((instance) => [instance.instanceId, instance]));
    return {
      status: outcome.status,
      body: {
        ...(outcome.error ? { error: outcome.error } : { granted: instancesById.get(outcome.grantedId) || null }),
        eventId: event.id,
        reward: "pull",
        capacity: IDLE_BACKLOG_CAP,
        readyCount: session.unseenPulls?.length ?? 0,
        mode: "idle-return",
        cards: (session.unseenPulls || []).map((id) => instancesById.get(id)).filter(Boolean),
        state: publicIdleState(session, now(), allCards, { ...runtimeProgression(), electionPreview }),
        specialWindow: openSpecialWindow(events.events, now(), session),
      },
    };
  }

  async function presentLeague(league, token, request) {
    if (!league) return null;
    const members = await store.scoreLeagueMembers(league.memberTokens, allCards);
    const presented = publicLeague(league, members, token, requestOrigin(request));
    presented.qrSvg = qrSvg(presented.joinUrl);
    // League badges need the other members' scores, so they are stamped here (the room is
    // prefetched with the community extras). The client refreshes state when this is non-empty.
    const earned = await stampEarnedAchievements(token, leagueAchievementMeasures(presented));
    if (earned.length) presented.earnedAchievements = earned;
    return presented;
  }

  /**
   * The idle warehouse settle, as a session mutator: due prepared packs become ready (unseen) cards
   * while the warehouse is below the cap, and the prepared queue is refilled. A pack lands whole, so
   * with loose gift cards waiting the last pack may pass the cap by a card or two. Shared by
   * /api/idle/settle and the event pull so the pull can settle and claim inside ONE transaction.
   *
   * Each prepared entry is one card: { packId, slot, availableAt, … }; the cards of a pack share
   * packId and availableAt. Entries without packId are the old one-card-every-three-hours queue:
   * those already due are paid out, and the first pack comes when the next old card was due.
   */
  async function settleIdleSession(current, currentMs, pool) {
    current.unseenPulls ??= [];
    await grantPendingStreakReward(current);
    sealPastPrizes(current, new Date(currentMs).toISOString(), jerusalemDay(currentMs));
    // Always: a level earned without a new grant (numbered copies started counting) queues its rank
    // rewards here. Idempotent: ranks already pending or claimed are not added again.
    syncProgression(current, allCards, studioContent?.gameConfig?.progression, currentMs);
    current.preparedPulls = (current.preparedPulls || [])
      .filter((pull) => pull?.instanceId && pull?.cardId && Number.isFinite(Date.parse(pull.availableAt)))
      .sort((left, right) => Date.parse(left.availableAt) - Date.parse(right.availableAt));
    current.idleDuplicateStreak ??= 0;
    current.idlePullCount ??= 0;
    const coldStart = isIdleColdStart(current);
    const fallbackAnchor = Date.parse(current.nextIdleAt || current.idleAnchorAt || current.createdAt);
    const anchorAt = Number.isFinite(fallbackAnchor) ? fallbackAnchor : currentMs;
    const dueAt = (pull) => Date.parse(pull.availableAt);
    const oldCards = current.preparedPulls.filter((pull) => !pull.packId);
    const oldNext = oldCards.find((pull) => dueAt(pull) > currentMs);
    current.preparedPulls = current.preparedPulls.filter((pull) => pull.packId || dueAt(pull) <= currentMs);
    let scheduleAt = oldNext
      ? dueAt(oldNext)
      : current.preparedPulls.length ? dueAt(current.preparedPulls.at(-1)) + IDLE_INTERVAL_MS : anchorAt;

    // A pack is drawn from the sets in rotation when it lands, so a pack prepared today for after a
    // launch already holds the new set, and a finished set never slips through.
    const pools = new Map();
    const poolAt = (at) => {
      if (at <= currentMs) return pool;
      if (!pools.has(at)) pools.set(at, droppableCards(allCards, at));
      return pools.get(at).length ? pools.get(at) : pool;
    };
    const drawSlot = (slot, at, inventory, duplicateStreak) => generateIdlePull(idlePullOptions(
      poolAt(at), inventory, duplicateStreak, { at: Math.max(at, currentMs), rarities: IDLE_PACK_SLOTS[slot] },
    ));
    for (const prepared of current.preparedPulls) {
      if (!prepared.packId || poolAt(dueAt(prepared)).some(({ id }) => id === prepared.cardId)) continue;
      const counts = grantedCopyCounts(current);
      Object.assign(prepared, drawSlot(prepared.slot, dueAt(prepared), counts, 0));
      prepared.isNew = !counts[prepared.cardId];
    }

    const fillPreparedQueue = () => {
      const simulatedInventory = grantedCopyCounts(current);
      let simulatedDuplicateStreak = current.idleDuplicateStreak;
      for (const prepared of current.preparedPulls) {
        const isNew = !simulatedInventory[prepared.cardId];
        simulatedInventory[prepared.cardId] = (simulatedInventory[prepared.cardId] ?? 0) + 1;
        simulatedDuplicateStreak = isNew ? 0 : simulatedDuplicateStreak + 1;
      }
      const preparedCapacity = Math.max(0, IDLE_BACKLOG_CAP - current.unseenPulls.length);
      while (current.preparedPulls.length < preparedCapacity) {
        const packId = randomUUID();
        for (let slot = 0; slot < IDLE_PACK_SIZE; slot += 1) {
          const pull = drawSlot(slot, scheduleAt, simulatedInventory, simulatedDuplicateStreak);
          const isNew = !simulatedInventory[pull.cardId];
          current.preparedPulls.push({
            instanceId: randomUUID(),
            packId,
            slot,
            cardId: pull.cardId,
            finish: pull.finish,
            isNew,
            acquiredBy: "idle",
            availableAt: new Date(scheduleAt).toISOString(),
            preparedAt: new Date(currentMs).toISOString(),
          });
          simulatedInventory[pull.cardId] = (simulatedInventory[pull.cardId] ?? 0) + 1;
          simulatedDuplicateStreak = isNew ? 0 : simulatedDuplicateStreak + 1;
        }
        scheduleAt += IDLE_INTERVAL_MS;
      }
    };

    fillPreparedQueue();
    if (coldStart) {
      scheduleAt = applyIdleStarterReady(current.preparedPulls, currentMs, scheduleAt);
    }
    const granted = [];
    while (
      current.unseenPulls.length < IDLE_BACKLOG_CAP
      && Date.parse(current.preparedPulls[0]?.availableAt) <= currentMs
    ) {
      const { packId, availableAt, instanceId: firstId } = current.preparedPulls[0];
      const size = packId ? current.preparedPulls.filter((pull) => pull.packId === packId).length : 1;
      const cardsInPack = [];
      for (const prepared of current.preparedPulls.splice(0, size)) {
        const instance = await grantCard(current, prepared, {
          acquiredBy: "idle",
          // The shared time is how the client knows which waiting cards came in one pack.
          pulledAt: availableAt,
          instanceId: prepared.instanceId,
        });
        current.idleDuplicateStreak = instance.isNew ? 0 : current.idleDuplicateStreak + 1;
        current.idlePullCount += 1;
        cardsInPack.push(instance);
      }
      current.packs.push({
        packId: `idle-${packId || firstId}`,
        mode: "idle",
        pulledAt: availableAt,
        nextDailyAt: null,
        cards: cardsInPack,
      });
      granted.push(...cardsInPack);
    }
    if (current.unseenPulls.length >= IDLE_BACKLOG_CAP && scheduleAt <= currentMs) {
      scheduleAt = currentMs + IDLE_INTERVAL_MS;
    }
    fillPreparedQueue();
    current.nextIdleAt = current.preparedPulls[0]?.availableAt ?? new Date(scheduleAt).toISOString();
    current.idleAnchorAt ??= new Date(anchorAt).toISOString();
    current.packs = current.packs.slice(-100);
    current.instances = keepRecentInstances(current.instances);
    const instancesById = new Map(current.instances.map((instance) => [instance.instanceId, instance]));
    return {
      granted,
      queue: current.unseenPulls.map((instanceId) => instancesById.get(instanceId)).filter(Boolean),
    };
  }

  async function settleIdle(token) {
    const currentMs = now();
    const pool = droppableCards(allCards, currentMs);
    if (!pool.length) return { error: "NO_ACTIVE_RELEASE" };
    const result = await store.withSession(token, (current) => settleIdleSession(current, currentMs, pool));
    if (!result) return { error: "INVALID_SESSION", status: 401 };
    const session = store.getSession(token);
    return {
      mode: "idle-return",
      newlySettledCount: result.granted.length,
      cards: result.queue,
      state: publicIdleState(session, currentMs, allCards, { ...runtimeProgression(), electionPreview }),
    };
  }
  function numberedCopiesTable() {
    return normalizeNumberedCopiesByRarity(studioContent?.gameConfig?.progression?.numberedCopiesByRarity);
  }
  function numberedSetIds() {
    return normalizeNumberedSets(
      studioContent?.gameConfig?.progression?.numberedSets,
      (studioContent?.gameConfig?.releaseSets || []).map(({ id }) => id),
    );
  }

  /**
   * Studio debug pull: the idle pull pipeline (live pack table, set weights, active pool) filtered
   * to one rarity, serialized like a real grant. Read-only: no store call, no stamp claim, no
   * inventory/credit/progress/pity change. Rarity 4 previews a numbered copy without claiming one.
   */
  function studioDebugPull(rarity) {
    const currentMs = now();
    const sets = numberedSetIds();
    const active = droppableCards(allCards, currentMs);
    const eligible = allCards.filter((card) => !card.eventOnly && card.idleEligible === true);
    const matches = (card) => (rarity === 4
      ? stampEligible(card, sets, numberedCopiesTable())
      : rarity ? rarityTier(card) === DEBUG_PULL_TIERS[rarity] : true);
    const pool = [active, eligible].map((cardsIn) => cardsIn.filter(matches)).find((list) => list.length);
    if (!pool) return null;
    const pull = generateIdlePull(idlePullOptions(pool, {}, 0));
    const card = cardsById.get(pull.cardId);
    const pulledAt = new Date(currentMs).toISOString();
    const stamp = rarity === 4 ? { index: 1, of: stampMax(card, numberedCopiesTable()) } : null;
    return pullInstance(pull, {
      instanceId: `studio-debug-${randomUUID()}`,
      pulledAt,
      isNew: false,
      acquiredBy: "studio-debug",
      stamp,
    });
  }

  /**
   * Studio debug pull of one chosen catalog card: same instance shape and no-save semantics as
   * studioDebugPull. A numbered-eligible card uses the idle 1-in-N roll and does not claim a stamp.
   */
  function studioPreviewStamp(card) {
    const copies = numberedCopiesTable();
    if (!stampEligible(card, numberedSetIds(), copies)) return null;
    const max = stampMax(card, copies);
    const every = normalizeNumberedEvery(studioContent?.gameConfig?.progression?.numberedEvery);
    if (!rollNumberedStamp(0, max, every, numberedRandom)) return null;
    const drawn = drawNumberedIndex(openNumberPool(0, max), numberedRandom);
    return drawn ? { index: drawn.index, of: max } : null;
  }

  function studioDebugPullCard(card) {
    const pulledAt = new Date(now()).toISOString();
    return pullInstance({ cardId: card.id, finish: rarityTier(card) }, {
      instanceId: `studio-debug-${randomUUID()}`,
      pulledAt,
      isNew: false,
      acquiredBy: "studio-debug",
      stamp: studioPreviewStamp(card),
    });
  }

  async function grantCard(session, pull, { acquiredBy, pulledAt, instanceId = randomUUID(), creditNow = false, warehouse = true, forcedStamp = null }) {
    const isNew = !grantedCopyCounts(session)[pull.cardId];
    if (creditNow) {
      session.inventory[pull.cardId] = (session.inventory[pull.cardId] ?? 0) + 1;
    }
    const card = cardsById.get(pull.cardId);
    let stamp = null;
    if (forcedStamp) {
      const index = Math.round(Number(forcedStamp.index));
      const of = Math.round(Number(forcedStamp.of));
      stamp = index > 0 && of > 0 ? { index, of } : null;
    } else if (stampFromGrant(card, numberedSetIds(), acquiredBy, numberedCopiesTable())) {
      stamp = await store.claimNumberedStamp(
        stampKey(card),
        stampMax(card, numberedCopiesTable()),
        normalizeNumberedEvery(studioContent?.gameConfig?.progression?.numberedEvery),
      );
    }
    const instance = pullInstance(pull, {
      instanceId,
      pulledAt,
      isNew,
      acquiredBy,
      seenAt: creditNow ? pulledAt : null,
      stamp,
    });
    session.instances.push(instance);
    if (!creditNow && warehouse) {
      session.unseenPulls ??= [];
      session.unseenPulls.push(instance.instanceId);
    }
    return instance;
  }

  function streakRewardPool(pool, reward) {
    if (reward?.kind !== "rarity") return pool;
    const tier = STREAK_STAR_TIERS[reward.stars] || "Common";
    const filtered = pool.filter((card) => rarityTier(card) === tier);
    return filtered.length ? filtered : pool;
  }

  /** A bonus-day gift pulls only from its set; star odds stay the set's own pack odds. */
  function rewardSetPool(pool, reward) {
    if (!reward?.setId) return pool;
    const inSet = pool.filter((card) => card.releaseSetId === reward.setId);
    return inSet.length ? inSet : pool;
  }

  function creditStreakInstance(session, instance, seenAt) {
    if (!instance || instance.seenAt) return false;
    instance.seenAt = seenAt;
    session.inventory ??= {};
    const total = (session.instances || []).filter((item) => item.cardId === instance.cardId).length;
    const current = session.inventory[instance.cardId] ?? 0;
    if (current >= total) return false;
    session.inventory[instance.cardId] = current + 1;
    return true;
  }

  function creditAbandonedStreakRewards(session, seenAt) {
    let credited = 0;
    for (const instance of session.instances || []) {
      if (!/^streak-\d+$/.test(String(instance.acquiredBy || ""))) continue;
      if (creditStreakInstance(session, instance, seenAt)) credited += 1;
    }
    return credited;
  }

  /** A granted prize from an earlier day. Today's gift stays unopened until the player redeems it. */
  function isPastPrize(acquiredBy, today, streakDay) {
    const acquired = String(acquiredBy || "");
    const dateMatch = acquired.match(/^date-(\d{4}-\d{2}-\d{2})$/);
    if (dateMatch) return dateMatch[1] !== today;
    const streakMatch = acquired.match(/^streak-(\d+)$/);
    if (streakMatch) return Number(streakMatch[1]) !== streakDay;
    return false;
  }

  function unseenPastPrize(session, today, streakDay) {
    return (session.instances || []).some((instance) => instance && !instance.seenAt && isPastPrize(instance.acquiredBy, today, streakDay));
  }

  /** The green stamp means the gift was taken. Past grants are credited and closed, not reopened. */
  function sealPastPrizes(session, seenAt, today = session.visitDay) {
    const streakDay = calendarDay(session.visitStreak);
    let credited = 0;
    for (const instance of session.instances || []) {
      if (!isPastPrize(instance?.acquiredBy, today, streakDay)) continue;
      if (creditStreakInstance(session, instance, seenAt)) credited += 1;
    }
    return credited;
  }

  /**
   * A prize pack: the same three cards and rarity odds as a timed pack. Its cards share acquiredBy
   * and pulledAt, which is how the client opens them together.
   */
  async function grantPrizePack(session, pool, { acquiredBy, pulledAt, warehouse = true }) {
    const cards = [];
    for (const rarities of IDLE_PACK_SLOTS) {
      const pull = generateIdlePull(idlePullOptions(pool, grantedCopyCounts(session), session.idleDuplicateStreak || 0, { rarities }));
      const instance = await grantCard(session, pull, { acquiredBy, pulledAt, warehouse });
      session.idleDuplicateStreak = instance.isNew ? 0 : (session.idleDuplicateStreak || 0) + 1;
      cards.push(instance);
    }
    return cards;
  }

  /** Credits every card of an opened prize. Returns how many were still unopened. */
  function creditPrize(session, cards) {
    const seenAt = new Date(now()).toISOString();
    return cards.filter((instance) => creditStreakInstance(session, instance, seenAt)).length;
  }

  /** A calendar prize: a full pack, one card of a star tier, or the fixed promo card. Returns its cards. */
  async function grantReward(session, reward, { acquiredBy, packPrefix }) {
    const currentMs = now();
    const pulledAt = new Date(currentMs).toISOString();
    let cards = [];
    if (reward?.cardId) {
      const card = cardsById.get(reward.cardId);
      if (!card) return null;
      cards = [await grantCard(session, { cardId: card.id, finish: "Promotion" }, {
        acquiredBy,
        pulledAt,
        warehouse: false,
        forcedStamp: reward.stamp || null,
      })];
    } else {
      const pool = streakRewardPool(rewardSetPool(droppableCards(allCards, currentMs), reward), reward);
      if (!pool.length) return null;
      if (reward?.kind === "pack") {
        cards = await grantPrizePack(session, pool, { acquiredBy, pulledAt, warehouse: false });
      } else {
        const pull = generateIdlePull(idlePullOptions(pool, grantedCopyCounts(session), session.idleDuplicateStreak || 0));
        cards = [await grantCard(session, pull, { acquiredBy, pulledAt, warehouse: false })];
      }
    }
    if (!cards.length) return null;
    session.packs ??= [];
    session.packs.push({
      packId: `${packPrefix}-${cards[0].instanceId}`,
      mode: reward.kind === "pack" ? "streak-pack" : "streak-card",
      pulledAt,
      nextDailyAt: null,
      cards,
    });
    session.packs = session.packs.slice(-100);
    return cards;
  }

  async function grantPendingStreakReward(session) {
    const rewardDay = calendarDay(session.visitStreak);
    const reward = streakRewardForDay(rewardDay);
    session.pendingStreakReward = null;
    if (!reward) return null;
    session.visitStreakClaims ??= [];
    if (session.visitStreakClaims.includes(rewardDay)) return null;
    const acquiredBy = streakAcquiredBy(session.visitStreak, rewardDay);
    const cards = await grantReward(session, reward, {
      acquiredBy,
      packPrefix: `streak-${session.visitStreak}`,
    });
    if (!cards) return null;
    session.visitStreakClaims = [...new Set([...session.visitStreakClaims, rewardDay])];
    // Leave the prize unseen until the player opens it, so a pack can still play the rip.
    return cards;
  }

  async function grantPendingDatePrize(session) {
    const today = session.visitDay;
    const reward = today ? datePrizeFor(today) : null;
    if (!reward) return null;
    session.visitDateClaims ??= [];
    const claimKey = dateClaimKey(today);
    if (session.visitDateClaims.includes(claimKey)) return null;
    const acquiredBy = dateAcquiredBy(today);
    const cards = await grantReward(session, reward, {
      acquiredBy,
      packPrefix: `date-${claimKey}`,
    });
    if (!cards) return null;
    session.visitDateClaims = [...new Set([...session.visitDateClaims, claimKey])];
    return cards;
  }

  async function stampVisitAndGrant(token) {
    const session = store.getSession(token);
    if (!session) return;
    const today = jerusalemDay(now());
    const sameDay = session.visitDay === today;
    const day = calendarDay(session.visitStreak);
    const streakDue = sameDay && Boolean(streakRewardForDay(day)) && !(session.visitStreakClaims || []).includes(day);
    const seal = sameDay && unseenPastPrize(session, today, day);
    if (sameDay && !session.pendingStreakReward && !streakDue && !seal) return;
    await store.withSession(token, async (current) => {
      const stamped = applyVisitStreak(current, now());
      const seenAt = new Date(now()).toISOString();
      if (stamped.reset) {
        const credited = creditAbandonedStreakRewards(current, seenAt);
        if (credited) syncProgression(current, allCards, { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel }, now());
      }
      const sealed = sealPastPrizes(current, seenAt);
      if (sealed) syncProgression(current, allCards, studioContent?.gameConfig?.progression, now());
      await grantPendingStreakReward(current);
    });
  }

  async function persistStudioConfig() {
    if (!studioContent) return;
    await store.saveStudioConfig({
      gameConfig: {
        revealTiming: studioContent.gameConfig.revealTiming,
        visual: studioContent.gameConfig.visual,
        progression: studioContent.gameConfig.progression,
        releaseSets: studioContent.gameConfig.releaseSets,
        pack: normalizePackConfig(studioContent.gameConfig.pack),
      },
      avatars: avatarCatalog.avatars || [],
    });
    if (avatarsPath && !databaseUrl) {
      const canonicalAvatars = path.resolve(path.dirname(cardsPath), "avatars.json");
      if (path.resolve(avatarsPath) !== canonicalAvatars) {
        await writeJsonAtomic(avatarsPath, avatarCatalog);
      }
    }
    if (studioContentPath && !databaseUrl) {
      const canonicalStudio = path.resolve(path.dirname(cardsPath), "studio-content.json");
      if (path.resolve(studioContentPath) !== canonicalStudio) {
        await writeJsonAtomic(studioContentPath, studioContent);
      }
    }
  }

  async function buildBootstrap(token, studioRequest) {
    const settled = await settleIdle(token);
    await stampVisitAndGrant(token);
    const idleReturn = settled.error
      ? { mode: "idle-return", newlySettledCount: 0, cards: [], state: stateFor(store.getSession(token)) }
      : { ...settled, state: stateFor(store.getSession(token)) };
    await store.expireTrades(new Date(now()).toISOString());
    return {
      token,
      catalog: { cards: allCards },
      editorial: publicEditorial(debugEnabled && studioRequest),
      activity: await store.activitySummary(),
      studioContent: studioRequest && studioContent
        ? { ...studioContent, debugEnabled: debugEnabled && studioRequest, studioEnabled: true }
        : null,
      gameConfig: publicGameConfig(),
      leaderboards: await store.leaderboardSummary(allCards, now(), token),
      specials,
      idleReturn,
      trades: await store.listTrades(token, { tradeUnlockLevel }),
      events: publicEvents(store.getSession(token)),
    };
  }

  async function prepareDebugTradeBoardForViewer(viewerToken, debugRequest) {
    const { qaTradeSamplesAllowed, ensureDebugTradeBoard, ensureDebugTradeViewerKit } = await import("./trade-debug-samples.js");
    if (!viewerToken || !qaTradeSamplesAllowed({ debugRequest, env: process.env })) return;
    await ensureDebugTradeBoard({ store, allCards, cardsById, now, grantCard });
    await ensureDebugTradeViewerKit({ store, allCards, cardsById, now, grantCard, viewerToken });
  }

  const handleRequest = async function handler(request, response) {
    const requestId = randomUUID();
    response.setHeader("x-request-id", requestId);
    try {
      const url = new URL(request.url, "http://localhost");
      const canonicalHost = String(process.env.CANONICAL_HOST || "").trim().toLowerCase();
      const requestHost = String(request.headers["x-forwarded-host"] || request.headers.host || "").split(",")[0].trim().toLowerCase();
      const isLocalHost = !requestHost || requestHost.startsWith("localhost") || requestHost.startsWith("127.0.0.1");
      if (
        canonicalHost
        && !isLocalHost
        && requestHost !== canonicalHost
        && request.method === "GET"
        && !url.pathname.startsWith("/api/")
      ) {
        const location = `https://${canonicalHost}${url.pathname}${url.search}`;
        response.writeHead(301, { ...SECURITY_HEADERS, location });
        response.end();
        return;
      }
      const debugRequest = debugEnabled && isLoopbackRequest(request);
      const studioBySecret = debugRequest
        || (studioSecretEnabled && secretsMatch(studioSecretFrom(request), studioSecret));
      // Studio identity: the bearer session token must be allowlisted AND be a real session.
      let studioDecision = null;
      const studioRequest = () => {
        studioDecision ??= (async () => {
          if (studioBySecret) return true;
          const token = bearer(request);
          if (!studioUserAllowed(token, studioUserHashes)) return false;
          await store.hydrateSession(token);
          return Boolean(store.getSession(token));
        })();
        return studioDecision;
      };
      const cronRequest = Boolean(cronSecret) && secretsMatch(bearer(request), cronSecret);
      if (!debugRequest) {
        response.setHeader(
          "content-security-policy",
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.public.blob.vercel-storage.com; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        );
      }
      if (databaseUrl && url.pathname.startsWith("/api/") && !STATELESS_API_PATHS.has(url.pathname) && !url.pathname.startsWith("/api/public-binder/")) {
        await store.refresh();
      }

      if (request.method === "GET" && url.pathname === "/api/health") {
        const health = await store.health();
        json(response, 200, { status: health.ok ? "ok" : "degraded", backend: health.backend || "json" });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/warm") {
        await store.refreshCardHolderSnapshot().catch(() => null);
        json(response, 200, { status: "ready" });
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/session") {
        const createdAt = new Date(now()).toISOString();
        const input = await readJson(request);
        const token = await store.createSession(createdAt, {
          inviteCode: input.invite || url.searchParams.get("invite") || url.searchParams.get("ref"),
        });
        setSessionCookie(response, token, request);
        json(response, 201, { token });
        return;
      }

      if (request.method === "GET" && url.pathname.startsWith("/api/public-binder/")) {
        const slug = normalizePublicBinderSlug(decodeURIComponent(url.pathname.slice("/api/public-binder/".length)));
        const owner = slug ? await store.getPublicBinder(slug) : null;
        if (!owner) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        // The viewer's own album (opened from their own share link) opens as their normal binder.
        // Only a boolean about the viewer: nothing about the owner's session is exposed.
        const viewerToken = bearer(request);
        const viewer = viewerToken ? await store.hydrateSession(viewerToken).catch(() => null) : null;
        const isOwner = Boolean(viewer && normalizePublicBinderSlug(viewer.publicBinderSlug) === slug);
        json(response, 200, { ...publicBinderView(owner), isOwner });
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/bugs") {
        const input = await readJson(request);
        const result = await createGithubBugFromBody(process.env, input, request.headers);
        if (!result.ok) {
          json(response, result.status, { error: result.error });
          return;
        }
        json(response, 200, { success: true, issueUrl: result.issueUrl }, result.headers || {});
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/catalog") {
        json(response, 200, { cards: allCards });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/specials") {
        json(response, 200, specials);
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/editorial") {
        json(response, 200, publicEditorial(debugRequest));
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/studio/content") {
        if (!(await studioRequest()) || !studioContent) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        json(response, 200, { ...studioContent, debugEnabled, studioEnabled: true });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/studio/daily-users") {
        if (!(await studioRequest())) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 14));
        json(response, 200, await store.dailyUserSeries(days, now()));
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/studio/debug-pull") {
        if (!(await studioRequest())) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        const input = await readJson(request);
        const cardId = typeof input?.cardId === "string" ? input.cardId.trim() : "";
        if (cardId) {
          const card = cardsById.get(cardId);
          if (!card) {
            json(response, 400, { error: "UNKNOWN_CARD" });
            return;
          }
          const instance = studioDebugPullCard(card);
          json(response, 200, {
            packId: `studio-debug-${Date.now()}`,
            mode: "studio-debug",
            debug: true,
            rarity: null,
            cardId: card.id,
            pulledAt: instance.pulledAt,
            cards: [instance],
          });
          return;
        }
        const rarity = normalizeDebugRarity(input?.rarity);
        if (rarity === undefined) {
          json(response, 400, { error: "INVALID_RARITY" });
          return;
        }
        const instance = studioDebugPull(rarity);
        if (!instance) {
          json(response, 409, { error: "NO_CARD_FOR_RARITY" });
          return;
        }
        json(response, 200, {
          packId: `studio-debug-${Date.now()}`,
          mode: "studio-debug",
          debug: true,
          rarity,
          pulledAt: instance.pulledAt,
          cards: [instance],
        });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/studio/reports") {
        if (!(await studioRequest())) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        json(response, 200, { reports: await store.listReports() });
        return;
      }

      const studioReport = url.pathname.match(/^\/api\/studio\/reports\/([^/]+)$/);
      if (request.method === "POST" && studioReport) {
        if (!(await studioRequest())) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        const input = await readJson(request);
        const status = String(input.status || "");
        const reviewerNote = String(input.reviewerNote || "").trim().slice(0, 2000) || null;
        if (!["open", "reviewing", "resolved", "rejected"].includes(status)) {
          json(response, 400, { error: "INVALID_REPORT_STATUS" });
          return;
        }
        const updated = await store.updateReport(
          decodeURIComponent(studioReport[1]),
          status,
          reviewerNote,
          new Date(now()).toISOString(),
        );
        json(response, updated ? 200 : 404, updated ? { updated: true } : { error: "REPORT_NOT_FOUND" });
        return;
      }

      // --- Automated Card-Generation Pipeline Endpoints (Studio Checkpoint 1 & 2 + Cron) ---
      if (url.pathname.startsWith("/api/studio/pipeline/")) {
        if (!cronRequest && !(await studioRequest())) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }

        if (request.method === "GET" && url.pathname === "/api/studio/pipeline/candidates") {
          const statusFilter = url.searchParams.get("status") || "all";
          const limit = Number(url.searchParams.get("limit")) || 200;
          const [candidates, runs] = await Promise.all([
            store.listQuoteCandidates({ status: statusFilter, limit }),
            store.listScrapeRuns(10),
          ]);
          const speakerCounts = {};
          const partyCounts = {};
          for (const card of allCards) {
            if (card.eventOnly) continue;
            const sp = String(card.titleHe || card.hebrewTitle || "").trim();
            if (sp) speakerCounts[sp] = (speakerCounts[sp] || 0) + 1;
            if (card.set) partyCounts[card.set] = (partyCounts[card.set] || 0) + 1;
          }
          json(response, 200, {
            candidates,
            runs,
            speakerCounts,
            partyCounts,
            parties: (studioContent?.parties || []).map((p) => ({
              id: p.id,
              displayNameHe: p.displayNameHe,
              pip: p.pip,
            })),
            defaultStylePreset: DEFAULT_STYLE_PRESET,
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/studio/pipeline/candidates") {
          const body = await readJson(request);
          const sourceUrl = normalizeSourceUrl(body.sourceUrl || "");
          const speakerNameHe = String(body.speakerNameHe || "").trim();
          const displayText = String(body.displayText || body.originalText || "").trim();
          if (!sourceUrl || !speakerNameHe || !displayText) {
            json(response, 400, { error: "CANDIDATE_FIELDS_REQUIRED" });
            return;
          }
          const result = await store.upsertQuoteCandidates([{
            sourceUrl,
            publisher: String(body.publisher || "").trim(),
            publishedAt: body.publishedAt || new Date(now()).toISOString(),
            speakerNameHe,
            speakerNameEn: String(body.speakerNameEn || "").trim(),
            partyId: String(body.partyId || "").trim(),
            originalText: String(body.originalText || displayText).trim(),
            displayText: displayText.slice(0, 140),
            quoteStatus: ["exact", "shortened", "disputed"].includes(body.quoteStatus) ? body.quoteStatus : "exact",
            contextHe: String(body.contextHe || "").trim(),
            rationaleHe: String(body.rationaleHe || "").trim(),
            suggestedRarity: ["Common", "Uncommon", "Rare"].includes(body.suggestedRarity) ? body.suggestedRarity : "Common",
            suggestedScene: String(body.suggestedScene || "").trim(),
            // "moment": a notable event (speech, walkout, clash) carried by a line said in it.
            cardKind: body.cardKind === "moment" ? "moment" : "quote",
            coverageScore: computeCoverageScore({
              speakerNameHe,
              partyId: String(body.partyId || "").trim(),
              existingCards: allCards,
            }),
            status: ["pending", "approved", "rejected", "hold"].includes(body.status) ? body.status : "pending",
          }]);
          json(response, 201, { ...result, candidates: await store.listQuoteCandidates({ limit: 200 }) });
          return;
        }

        const candMatch = url.pathname.match(/^\/api\/studio\/pipeline\/candidates\/([^/]+)$/);
        if (request.method === "PATCH" && candMatch) {
          const id = decodeURIComponent(candMatch[1]);
          const patch = await readJson(request);
          const updated = await store.updateQuoteCandidate(id, patch);
          if (!updated) {
            json(response, 404, { error: "CANDIDATE_NOT_FOUND" });
            return;
          }
          json(response, 200, { candidate: updated });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/studio/pipeline/scrape") {
          const body = await readJson(request).catch(() => ({}));
          const result = await runDailyScrape({
            store,
            allCards,
            studioContent: pipelineRoster || studioContent,
            sources: Array.isArray(body.sources) ? body.sources : null,
            fetchImpl: pipelineFetch,
            env: pipelineEnv,
            maxArticles: Math.min(40, Math.max(1, Number(body.maxArticles) || 24)),
            fetchArticleBodies: body.fetchArticleBodies !== false,
            allowHeuristicFallback: Boolean(body.allowHeuristicFallback),
          });
          json(response, 200, result);
          return;
        }

        if (request.method === "GET" && url.pathname === "/api/studio/pipeline/sets") {
          const statusFilter = url.searchParams.get("status") || "all";
          const sets = await store.listWeeklySets({ status: statusFilter });
          json(response, 200, {
            sets: sets.map((set) => ({
              ...set,
              stylePreset: normalizeStylePreset(set.stylePreset),
              publishCheck: validateSetForPublish(set),
            })),
            defaultStylePreset: DEFAULT_STYLE_PRESET,
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/studio/pipeline/sets/compose") {
          const body = await readJson(request).catch(() => ({}));
          const composed = await composeWeeklySet({
            store,
            allCards,
            setId: body.setId || null,
            nameHe: body.nameHe || null,
            nameEn: body.nameEn || null,
            targetCount: Number(body.targetCount) || 10,
            packWeight: Number(body.packWeight) || 30,
            stylePreset: body.stylePreset || {},
            candidateIds: Array.isArray(body.candidateIds) ? body.candidateIds : null,
            nowMs: now(),
          });
          if (composed.error) {
            json(response, 409, { error: composed.error });
            return;
          }
          let set = composed.set;
          const artErrors = [];
          if (body.autoGenerateArt) {
            for (const card of set.cards || []) {
              try {
                const art = await generateCardArt({
                  weeklySet: set,
                  card,
                  dataDir,
                  fetchImpl: pipelineFetch,
                  env: pipelineEnv,
                });
                await store.updateWeeklySetCard(set.id, card.id, art);
              } catch (error) {
                artErrors.push({ cardId: card.id, error: String(error?.message || error) });
              }
            }
            set = await store.getWeeklySet(set.id);
          }
          json(response, 201, {
            set: { ...set, publishCheck: validateSetForPublish(set) },
            artErrors,
          });
          return;
        }

        const setMatch = url.pathname.match(/^\/api\/studio\/pipeline\/sets\/([^/]+)$/);
        if (request.method === "PATCH" && setMatch) {
          const setId = decodeURIComponent(setMatch[1]);
          const existing = await store.getWeeklySet(setId);
          if (!existing) {
            json(response, 404, { error: "WEEKLY_SET_NOT_FOUND" });
            return;
          }
          const body = await readJson(request);
          const nextPreset = body.stylePreset
            ? normalizeStylePreset({ ...existing.stylePreset, ...body.stylePreset })
            : normalizeStylePreset(existing.stylePreset);
          const nextCards = (existing.cards || []).map((card) => (
            body.rebuildPrompts && card.artStatus !== "approved"
              ? { ...card, artPrompt: buildCardArtReference(card) }
              : card
          ));
          const updated = await store.saveWeeklySet({
            ...existing,
            nameHe: body.nameHe !== undefined ? String(body.nameHe).trim() : existing.nameHe,
            nameEn: body.nameEn !== undefined ? String(body.nameEn).trim() : existing.nameEn,
            packWeight: body.packWeight !== undefined ? Math.max(0, Math.min(1000, Number(body.packWeight) || 0)) : existing.packWeight,
            rarities: body.rarities || existing.rarities,
            status: ["draft", "art_review", "archived"].includes(body.status) ? body.status : existing.status,
            stylePreset: nextPreset,
            cards: nextCards,
          });
          if (updated.status === "published") await refreshDynamicCatalog();
          json(response, 200, { set: { ...updated, publishCheck: validateSetForPublish(updated) } });
          return;
        }

        const setCardMatch = url.pathname.match(/^\/api\/studio\/pipeline\/sets\/([^/]+)\/cards\/([^/]+)$/);
        if (request.method === "PATCH" && setCardMatch) {
          const setId = decodeURIComponent(setCardMatch[1]);
          const cardId = decodeURIComponent(setCardMatch[2]);
          const patch = await readJson(request);
          const updatedCard = await store.updateWeeklySetCard(setId, cardId, patch);
          if (!updatedCard) {
            json(response, 404, { error: "WEEKLY_CARD_NOT_FOUND" });
            return;
          }
          const set = await store.getWeeklySet(setId);
          if (set?.status === "published") await refreshDynamicCatalog();
          json(response, 200, { card: updatedCard, set: { ...set, publishCheck: validateSetForPublish(set) } });
          return;
        }

        const genArtMatch = url.pathname.match(/^\/api\/studio\/pipeline\/sets\/([^/]+)\/generate-art$/);
        if (request.method === "POST" && genArtMatch) {
          const setId = decodeURIComponent(genArtMatch[1]);
          const weeklySet = await store.getWeeklySet(setId);
          if (!weeklySet) {
            json(response, 404, { error: "WEEKLY_SET_NOT_FOUND" });
            return;
          }
          const body = await readJson(request).catch(() => ({}));
          const targets = body.cardId
            ? (weeklySet.cards || []).filter((c) => c.id === body.cardId)
            : (weeklySet.cards || []).filter((c) => body.forceAll || c.artStatus !== "approved");
          if (!targets.length) {
            json(response, 409, { error: "NO_CARDS_TO_GENERATE" });
            return;
          }
          const generated = [];
          const errors = [];
          for (const card of targets) {
            try {
              const art = await generateCardArt({
                weeklySet,
                card,
                customPrompt: body.cardId && body.artPrompt ? String(body.artPrompt) : null,
                dataDir,
                fetchImpl: pipelineFetch,
                env: pipelineEnv,
              });
              const updatedCard = await store.updateWeeklySetCard(setId, card.id, art);
              generated.push(updatedCard);
            } catch (error) {
              errors.push({ cardId: card.id, error: String(error?.message || error) });
            }
          }
          const refreshed = await store.getWeeklySet(setId);
          if (refreshed && refreshed.status === "draft" && generated.length) {
            await store.saveWeeklySet({ ...refreshed, status: "art_review" });
          }
          const finalSet = await store.getWeeklySet(setId);
          json(response, errors.length && !generated.length ? 502 : 200, {
            generatedCount: generated.length,
            errors,
            set: { ...finalSet, publishCheck: validateSetForPublish(finalSet) },
          });
          return;
        }

        const uploadArtMatch = url.pathname.match(/^\/api\/studio\/pipeline\/sets\/([^/]+)\/cards\/([^/]+)\/upload-art$/);
        if (request.method === "POST" && uploadArtMatch) {
          const setId = decodeURIComponent(uploadArtMatch[1]);
          const cardId = decodeURIComponent(uploadArtMatch[2]);
          // Manual art arrives as a base64 data URL (up to 6MB image in image-gen.js).
          const body = await readJson(request, 9 * 1024 * 1024);
          try {
            const art = await uploadCustomCardArt({
              setId,
              cardId,
              dataUrl: body.dataUrl,
              dataDir,
              fetchImpl: pipelineFetch,
              env: pipelineEnv,
            });
            const updatedCard = await store.updateWeeklySetCard(setId, cardId, art);
            if (!updatedCard) {
              json(response, 404, { error: "WEEKLY_CARD_NOT_FOUND" });
              return;
            }
            const set = await store.getWeeklySet(setId);
            if (set?.status === "published") await refreshDynamicCatalog();
            json(response, 200, { card: updatedCard, set: { ...set, publishCheck: validateSetForPublish(set) } });
          } catch (error) {
            json(response, 400, { error: String(error?.message || "UPLOAD_FAILED") });
          }
          return;
        }

        const publishMatch = url.pathname.match(/^\/api\/studio\/pipeline\/sets\/([^/]+)\/publish$/);
        if (request.method === "POST" && publishMatch) {
          const setId = decodeURIComponent(publishMatch[1]);
          const existing = await store.getWeeklySet(setId);
          if (!existing) {
            json(response, 404, { error: "WEEKLY_SET_NOT_FOUND" });
            return;
          }
          const check = validateSetForPublish(existing);
          if (!check.ok) {
            json(response, 409, { error: "PUBLISH_GATE_BLOCKED", blockers: check.blockers });
            return;
          }
          const published = await store.publishWeeklySet(setId, new Date(now()).toISOString());
          await refreshDynamicCatalog();
          json(response, 200, {
            set: { ...published, publishCheck: validateSetForPublish(published) },
            liveCardsCount: allCards.length,
          });
          return;
        }

        json(response, 404, { error: "PIPELINE_ROUTE_NOT_FOUND" });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/bootstrap") {
        let token = bearer(request);
        await store.hydrateSession(token);
        if (!store.getSession(token)) {
          token = await store.createSession(new Date(now()).toISOString(), {
            inviteCode: url.searchParams.get("invite") || url.searchParams.get("ref"),
          });
        }
        setSessionCookie(response, token, request);
        await store.ensureReferralCode(token);
        json(response, 200, await buildBootstrap(token, await studioRequest()));
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/home") {
        let token = bearer(request);
        await store.hydrateSession(token);
        if (!store.getSession(token)) {
          token = await store.createSession(new Date(now()).toISOString(), {
            inviteCode: url.searchParams.get("invite") || url.searchParams.get("ref"),
          });
        }
        await store.ensureBinderSlug(token);
        await store.ensureReferralCode(token);
        await stampVisitAndGrant(token);
        setSessionCookie(response, token, request);
        await prepareDebugTradeBoardForViewer(token, debugRequest);
        json(response, 200, {
          token,
          state: stateFor(store.getSession(token)),
          ...(studioUserAllowed(token, studioUserHashes) ? { studio: true } : {}),
        });
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/game-config") {
        json(response, 200, publicGameConfig());
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/presentation/content") {
        if (!debugRequest) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        json(response, 200, presentationContent);
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/activity") {
        json(response, 200, await store.activitySummary());
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/leaderboards") {
        json(response, 200, await store.leaderboardSummary(allCards, now(), bearer(request)));
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/card-holders") {
        const snapshot = await store.cardHolderSummary();
        const body = Buffer.from(JSON.stringify(snapshot), "utf8");
        response.writeHead(200, {
          ...SECURITY_HEADERS,
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=60, stale-while-revalidate=3600",
          "content-length": body.length,
        });
        response.end(request.method === "HEAD" ? undefined : body);
        return;
      }

      if (request.method === "GET" && url.pathname === "/api/community") {
        const token = bearer(request);
        await store.hydrateSession(token);
        await store.expireTrades(new Date(now()).toISOString());
        await prepareDebugTradeBoardForViewer(token, debugRequest);
        json(response, 200, {
          trades: { trades: await store.listTrades(token, { tradeUnlockLevel }), simulated: false },
          leaderboards: await store.leaderboardSummary(allCards, now(), token),
          activity: await store.activitySummary(),
          specialWindow: openSpecialWindow(events.events, now(), store.getSession(token)),
        });
        return;
      }

      if (request.method === "POST" && url.pathname === "/api/idle/settle") {
        const token = bearer(request);
        const idleReturn = await settleIdle(token);
        if (idleReturn.error) {
          json(response, idleReturn.status || 503, { error: idleReturn.error });
          return;
        }
        json(response, 200, idleReturn);
        return;
      }

      if (url.pathname.startsWith("/api/")) {
        const token = bearer(request);
        await store.hydrateSession(token);
        const session = store.getSession(token);
        if (!session) {
          json(response, 401, { error: "INVALID_SESSION" });
          return;
        }

        if (request.method === "GET" && url.pathname === "/api/state") {
          await store.ensureBinderSlug(token);
          json(response, 200, stateFor(store.getSession(token)));
          return;
        }

        // The achievements screen only: the slim home payload carries no achievements list.
        if (request.method === "GET" && url.pathname === "/api/achievements") {
          const current = store.getSession(token);
          json(response, 200, {
            revision: Number(current.stateRevision) || 0,
            ...achievementState(current, allCards, playerAchievements()),
          });
          return;
        }

        if (request.method === "GET" && url.pathname === "/api/referrals") {
          json(response, 200, {
            level: referralLevelGate(studioContent?.gameConfig),
            referrals: await listReferralRows(token),
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/referrals/claim") {
          const input = await readJson(request);
          const debugFail = debugRequest && String(request.headers["x-kalpi-debug"] || "") === "fail-referral-grant";
          const result = await claimReferral(token, input?.code, { failAfterGrant: debugFail });
          json(response, result.status, result.body);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/reports") {
          const input = await readJson(request);
          const reportId = String(input.reportId || "");
          const category = String(input.category || "");
          const details = String(input.details || "").trim();
          const cardId = String(input.cardId || "") || null;
          const pagePath = String(input.pagePath || "").slice(0, 500) || null;
          if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(reportId)) {
            json(response, 400, { error: "INVALID_REPORT_ID" });
            return;
          }
          if (!["source", "quote", "identity", "display", "name", "other"].includes(category)) {
            json(response, 400, { error: "INVALID_REPORT_CATEGORY" });
            return;
          }
          if (details.length < 5 || details.length > 2000) {
            json(response, 400, { error: "INVALID_REPORT_DETAILS" });
            return;
          }
          if (cardId && !cardsById.has(cardId)) {
            json(response, 400, { error: "INVALID_CARD" });
            return;
          }
          const queued = await store.submitReport({
            reportId,
            sessionToken: token,
            cardId,
            category,
            details,
            pagePath,
            createdAt: new Date(now()).toISOString(),
          });
          json(response, 202, queued);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/profile") {
          const input = await readJson(request);
          const displayName = normalizeDisplayName(input.displayName);
          if (!displayName) {
            json(response, 400, { error: "INVALID_DISPLAY_NAME" });
            return;
          }
          await store.setDisplayName(token, displayName);
          const requestedAvatar = String(input.avatarId || session.avatarId || "kid-boy");
          const saved = store.getSession(token);
          const level = bestLevelEver(saved, progressionState(saved, allCards, runtimeProgression(), now()).level);
          const avatar = (avatarCatalog.avatars || []).find((item) => item.id === requestedAvatar);
          if (avatar && level >= (avatar.unlockLevel || 1)) {
            await store.setAvatar(token, avatar.id);
          }
          const current = store.getSession(token);
          json(response, 200, { displayName: current.displayName, avatarId: current.avatarId });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/favorites") {
          const input = await readJson(request);
          const cardId = String(input.cardId || "");
          const card = cardsById.get(cardId);
          if (!card) {
            json(response, 400, { error: "INVALID_CARD" });
            return;
          }
          if (!session.inventory[cardId]) {
            json(response, 409, { error: "CARD_NOT_OWNED" });
            return;
          }
          await store.withSession(token, (current) => {
            current.favorites ??= [];
            const nextFavorite = typeof input.favorite === "boolean"
              ? input.favorite
              : !current.favorites.includes(cardId);
            current.favorites = nextFavorite
              ? [...new Set([...current.favorites, cardId])]
              : current.favorites.filter((id) => id !== cardId);
          });
          json(response, 200, await stateForToken(token));
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/idle/seen") {
          const input = await readJson(request);
          const requested = Array.isArray(input.instanceIds) ? input.instanceIds : [];
          const seenMs = now();
          const credited = await store.withSession(token, (current) => {
            const wasFull = (current.unseenPulls || []).length >= IDLE_BACKLOG_CAP;
            const result = creditSeenInstances(current, requested, new Date(seenMs).toISOString());
            // Leaving a full warehouse resumes the paused clock instead of paying out a slot that
            // came due while full (Guy's 8 -> 7 -> 8).
            if (wasFull && current.unseenPulls.length < IDLE_BACKLOG_CAP) resumeIdleClockAfterCap(current, seenMs);
            if (result.accepted.size) applyLoginStreak(current, seenMs);
            if (result.credited) {
              syncProgression(current, allCards, { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel }, seenMs);
            }
            return result;
          });
          if (credited?.idleCredited) {
            await store.incrementFaction(store.getSession(token)?.factionId, credited.idleCredited);
          }
          const acceptedInstanceIds = [...(credited?.accepted || [])];
          json(response, 200, { ...(await stateForToken(token)), acceptedInstanceIds });
          return;
        }

        if ((request.method === "GET" && url.pathname === "/api/quiz") || (request.method === "POST" && url.pathname === "/api/quiz/answer")) {
          if (!quizEnabled) {
            json(response, 404, { error: "QUIZ_DISABLED" });
            return;
          }
        }

        if (request.method === "GET" && url.pathname === "/api/quiz") {
          const currentMs = now();
          const day = jerusalemDay(currentMs);
          const result = await store.withSession(token, (current) => {
            if (current.quizWonDay === day) {
              return { available: false, wonToday: true };
            }
            if (current.currentQuiz && Date.parse(current.currentQuiz.expiresAt) > currentMs) {
              return { available: true, wonToday: false, ...current.currentQuiz.public };
            }
            const quiz = buildOwnedCardQuiz(current, quizCatalog(), rng, currentMs);
            if (!quiz) return { available: false, wonToday: false };
            current.currentQuiz = quiz;
            return { available: true, wonToday: false, ...quiz.public };
          });
          json(response, 200, result);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/quiz/answer") {
          const input = await readJson(request);
          const currentMs = now();
          const day = jerusalemDay(currentMs);
          const pool = droppableCards(allCards, currentMs);
          const result = await store.withSession(token, async (current) => {
            const quiz = current.currentQuiz;
            if (!quiz || quiz.quizId !== input.quizId) {
              return { status: 409, body: { error: "QUIZ_NOT_OPEN" } };
            }
            if (current.quizWonDay === day) {
              current.currentQuiz = null;
              return { status: 409, body: { error: "QUIZ_ALREADY_WON" } };
            }
            if (Date.parse(quiz.expiresAt) <= currentMs) {
              current.currentQuiz = null;
              return { status: 409, body: { error: "QUIZ_EXPIRED" } };
            }
            const correct = quiz.answers.role === input.answers?.role && quiz.answers.list === input.answers?.list;
            current.currentQuiz = null;
            if (!correct) {
              return { status: 200, body: { correct: false, wonToday: false, cardId: quiz.cardId } };
            }
            const pulledAt = new Date(currentMs).toISOString();
            const cards = await grantPrizePack(current, pool, { acquiredBy: "quiz", pulledAt });
            current.quizWonDay = day;
            current.packs.push({
              packId: `quiz-${cards[0].instanceId}`,
              mode: "quiz",
              pulledAt,
              nextDailyAt: null,
              cards,
            });
            current.packs = current.packs.slice(-100);
            return {
              status: 201,
              body: {
                correct: true,
                wonToday: true,
                cardId: quiz.cardId,
                cards,
                state: null,
              },
            };
          });
          if (result.status === 201) {
            result.body.state = await stateForToken(token);
          }
          json(response, result.status, result.body);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/rewards/level") {
          const result = await store.idempotent(
            token,
            idempotencyKey(request),
            url.pathname,
            async () => {
              const currentMs = now();
              const pool = droppableCards(allCards, currentMs);
              const reward = await store.withSession(token, async (current) => {
                syncProgression(current, allCards, { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel }, currentMs);
                const rank = current.pendingRankRewards?.shift();
                if (!rank) return null;
                const pulledAt = new Date(currentMs).toISOString();
                const cards = await grantPrizePack(current, pool, { acquiredBy: `rank-${rank}`, pulledAt });
                current.claimedRankRewards ??= [];
                current.claimedRankRewards.push(rank);
                return { rank, cards };
              });
              if (!reward) return { status: 409, body: { error: "NO_LEVEL_REWARD" } };
              return {
                status: 201,
                body: {
                  mode: "level-reward",
                  rank: reward.rank,
                  cards: reward.cards,
                  state: stateFor(store.getSession(token)),
                },
              };
            },
          );
          if (result.replayed) response.setHeader("idempotency-replayed", "true");
          json(response, result.status, result.body);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/prestige") {
          const result = await store.idempotent(
            token,
            idempotencyKey(request),
            url.pathname,
            async () => {
              const currentMs = now();
              const started = await store.withSession(token, async (current) => {
                const progression = syncProgression(current, allCards, { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel }, currentMs);
                if (!progression.canPrestige) return null;
                startPrestige(current, currentMs);
                return prestigeOf(current);
              });
              if (!started) return { status: 409, body: { error: "PRESTIGE_NOT_READY" } };
              return { status: 201, body: { prestige: started.count, state: stateFor(store.getSession(token)) } };
            },
          );
          if (result.replayed) response.setHeader("idempotency-replayed", "true");
          json(response, result.status, result.body);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/rewards/achievement") {
          const body = await readJson(request);
          const achievementId = String(body.achievementId || "").trim();
          if (!achievementId) {
            json(response, 400, { error: "ACHIEVEMENT_REQUIRED" });
            return;
          }
          const result = await store.idempotent(
            token,
            idempotencyKey(request) || `ach-reward:${achievementId}`,
            url.pathname,
            async () => {
              const currentMs = now();
              const fullPool = droppableCards(allCards, currentMs);
              const definitions = playerAchievements();
              const definition = definitions.find(({ id }) => id === achievementId);
              if (!definition) return { status: 404, body: { error: "ACHIEVEMENT_NOT_FOUND" } };
              const rewardMeta = achievementRewardForTier(definition.tier);
              const tierPool = filterPoolByExactRarity(fullPool, rewardMeta.rarity);
              if (!tierPool.length) return { status: 409, body: { error: "NO_ACTIVE_RELEASE" } };
              let extra = {};
              if (definition.rule === "league") {
                const leagues = await store.listLeagues(token).catch(() => []);
                if (leagues.some((league) => (league.members?.length || 0) >= 2)) {
                  extra = { league: 1 };
                }
              }
              const claimed = await store.withSession(token, async (current) => {
                stampAchievements(current, allCards, definitions, currentMs, extra);
                if (!current.achievementsEarned?.[achievementId]) return { error: "ACHIEVEMENT_NOT_EARNED" };
                current.claimedAchievementRewards ??= [];
                if (current.claimedAchievementRewards.includes(achievementId)) return { error: "ALREADY_CLAIMED" };
                const pull = generateIdlePull(idlePullOptions(tierPool, grantedCopyCounts(current), current.idleDuplicateStreak));
                const pulledAt = new Date(currentMs).toISOString();
                const instance = await grantCard(current, pull, {
                  acquiredBy: `achievement-${achievementId}`,
                  pulledAt,
                  creditNow: true,
                  warehouse: false,
                });
                current.claimedAchievementRewards.push(achievementId);
                current.idleDuplicateStreak = instance.isNew ? 0 : current.idleDuplicateStreak + 1;
                syncProgression(current, allCards, { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel }, currentMs);
                return { instance };
              });
              if (claimed?.error) return { status: 409, body: { error: claimed.error } };
              return {
                status: 201,
                body: {
                  mode: "achievement-reward",
                  achievementId,
                  reward: rewardMeta,
                  cards: [claimed.instance],
                  state: await stateForToken(token),
                },
              };
            },
          );
          if (result.replayed) response.setHeader("idempotency-replayed", "true");
          json(response, result.status, result.body);
          return;
        }

        if (request.method === "GET" && url.pathname === "/api/events") {
          json(response, 200, { events: publicEvents(session) });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/leagues") {
          const input = await readJson(request);
          const name = normalizeLeagueName(input.name) || "ליגה";
          const created = await store.createLeague(token, name, now());
          if (created.error) {
            json(response, leagueErrorStatus(created.error, 400), leagueErrorBody(created.error));
            return;
          }
          json(response, 201, { league: await presentLeague(created.league, token, request) });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/leagues/join") {
          const input = await readJson(request);
          const joined = await store.joinLeague(token, input.code);
          if (joined.error) {
            json(response, leagueErrorStatus(joined.error, 404), leagueErrorBody(joined.error));
            return;
          }
          json(response, 200, { league: await presentLeague(joined.league, token, request) });
          return;
        }

        // One league per player: the list carries at most one room. Legacy players who joined several
        // before the rule see the most recent; leaving it reveals the next, until they are in none.
        if (request.method === "GET" && url.pathname === "/api/leagues") {
          const current = currentLeagueOf(await store.listLeagues(token));
          json(response, 200, { leagues: current ? [await presentLeague(current, token, request)] : [] });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/leagues/leave") {
          const input = await readJson(request);
          const left = await store.leaveLeague(token, input.code);
          if (left.error) {
            json(response, leagueErrorStatus(left.error, 404), leagueErrorBody(left.error));
            return;
          }
          const next = currentLeagueOf(await store.listLeagues(token));
          json(response, 200, {
            left: true,
            leagues: next ? [await presentLeague(next, token, request)] : [],
          });
          return;
        }

        const leagueRoom = url.pathname.match(/^\/api\/leagues\/([^/]+)$/);
        if (request.method === "GET" && leagueRoom) {
          const league = await store.getLeague(decodeURIComponent(leagueRoom[1]));
          if (!league || !league.memberTokens.includes(token)) {
            json(response, 404, { error: "LEAGUE_NOT_FOUND" });
            return;
          }
          json(response, 200, { league: await presentLeague(league, token, request) });
          return;
        }

        if (request.method === "GET" && url.pathname === "/api/trades") {
          await store.expireTrades(new Date(now()).toISOString());
          await prepareDebugTradeBoardForViewer(token, debugRequest);
          json(response, 200, { trades: await store.listTrades(token, { tradeUnlockLevel }), simulated: false });
          return;
        }

        if (request.method === "GET" && url.pathname === "/api/polls") {
          json(response, 200, { polls: publicPolls(await store.pollResults(token)) });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/polls/vote") {
          const input = await readJson(request);
          if (!validPollVote(input?.pollId, input?.choice)) {
            json(response, 400, { error: "INVALID_POLL_VOTE" });
            return;
          }
          await store.votePoll(token, input.pollId, input.choice);
          json(response, 200, { polls: publicPolls(await store.pollResults(token)) });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/faction") {
          const input = await readJson(request);
          const factionId = input.factionId === null ? null : String(input.factionId || "");
          if (factionId !== null && !partyIds.has(factionId)) {
            json(response, 400, { error: "INVALID_FACTION" });
            return;
          }
          await store.setFaction(token, factionId);
          json(response, 200, await stateForToken(token));
          return;
        }

        async function verifyTradeUnlocked(sessionToken) {
          const current = store.getSession(sessionToken);
          const config = { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel };
          if (current?.tradeUnlocked) return { unlocked: true };
          if (current && tradeOpenFor(current, allCards, config, now())) {
            await store.withSession(sessionToken, (s) => { s.tradeUnlocked = true; });
            return { unlocked: true };
          }
          return {
            unlocked: false,
            owned: current ? progressionState(current, allCards, config, now()).climbed : 0,
            required: cardsForLevel(tradeUnlockLevel, config.thresholdOverrides),
            requiredLevel: tradeUnlockLevel,
          };
        }

        if (request.method === "POST" && url.pathname === "/api/trades") {
          const input = await readJson(request);
          const { parseCreateTradeInput, TRADE_MESSAGES_HE } = await import("./trade-core.js");
          const parsed = parseCreateTradeInput(input);
          for (const cardId of [...parsed.offered.cardIds, ...parsed.wanted.cardIds]) {
            if (!cardsById.has(cardId)) {
              json(response, 400, { error: "INVALID_CARD" });
              return;
            }
          }
          for (const cardId of parsed.wanted.cardIds) {
            const wanted = cardsById.get(cardId);
            if (!cardIsPackPullable(wanted) && !isFinishedSet(wanted?.releaseSetId, now())) {
              json(response, 400, { error: "WANTED_NOT_PULLABLE" });
              return;
            }
          }
          const gate = await verifyTradeUnlocked(token);
          if (!gate.unlocked) {
            json(response, 403, { error: "TRADE_LOCKED_MIN_CARDS", owned: gate.owned, required: gate.required });
            return;
          }
          const result = await store.idempotent(
            token,
            idempotencyKey(request),
            url.pathname,
            async () => {
              const created = await store.createTrade({
                sessionToken: token,
                offered: parsed.offered,
                wanted: parsed.wanted,
                offeredCardId: input.offeredCardId,
                wantedCardId: input.wantedCardId,
                createdAt: new Date(now()).toISOString(),
                expiresAt: new Date(now() + TRADE_TTL_MS).toISOString(),
                maxActiveTrades,
              });
              const trades = await store.listTrades(token, { tradeUnlockLevel });
              if (created?.blocked) {
                return {
                  status: 409,
                  body: {
                    error: "ACTIVE_TRADE_EXISTS",
                    trade: trades.find(({ tradeId }) => tradeId === created.existing.tradeId) || { ...created.existing, ownerToken: undefined },
                    trades,
                    simulated: false,
                  },
                };
              }
              if (created?.error) {
                return {
                  status: 400,
                  body: { error: created.error, messageHe: created.messageHe || TRADE_MESSAGES_HE.INVALID_TRADE },
                };
              }
              return created
                ? { status: 201, body: { trade: { ...created, ownerToken: undefined }, trades, simulated: false } }
                : { status: 400, body: { error: "INVALID_TRADE", messageHe: TRADE_MESSAGES_HE.INVALID_TRADE } };
            },
          );
          if (result.replayed) response.setHeader("idempotency-replayed", "true");
          json(response, result.status, result.body);
          return;
        }

        const tradeHide = url.pathname.match(/^\/api\/trades\/([^/]+)\/hide$/);
        if (request.method === "POST" && tradeHide) {
          const hidden = await store.hideTrade({
            tradeId: tradeHide[1],
            sessionToken: token,
          });
          if (!hidden) {
            json(response, 404, { error: "TRADE_NOT_HIDEABLE" });
            return;
          }
          json(response, 200, { trades: await store.listTrades(token), simulated: false });
          return;
        }

        const tradeCancel = url.pathname.match(/^\/api\/trades\/([^/]+)\/cancel$/);
        if (request.method === "POST" && tradeCancel) {
          const trade = await store.cancelTrade({
            tradeId: tradeCancel[1],
            sessionToken: token,
            cancelledAt: new Date(now()).toISOString(),
          });
          if (!trade) {
            json(response, 409, { error: "TRADE_NOT_CANCELLABLE" });
            return;
          }
          const trades = await store.listTrades(token, { tradeUnlockLevel });
          json(response, 200, { trade: trades.find(({ tradeId }) => tradeId === tradeCancel[1]), trades, simulated: false });
          return;
        }

        const tradeMatch = url.pathname.match(/^\/api\/trades\/([^/]+)\/simulate-accept$/);
        if (request.method === "POST" && tradeMatch) {
          if (!debugRequest) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const currentTrade = (await store.listTrades(token, { tradeUnlockLevel })).find(({ tradeId }) => tradeId === tradeMatch[1]);
          const wanted = currentTrade ? cardsById.get(currentTrade.wantedCardId) : null;
          const trade = wanted ? await store.simulateTradeMatch({
            tradeId: tradeMatch[1],
            sessionToken: token,
            acceptedAt: new Date(now()).toISOString(),
            finish: rarityTier(wanted),
          }) : null;
          if (!trade) {
            json(response, 400, { error: "TRADE_NOT_MATCHABLE" });
            return;
          }
          json(response, 200, {
            trade: { ...trade, ownerToken: undefined },
            state: await stateForToken(token),
            simulated: true,
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/streak/ack") {
          await store.withSession(token, (current) => {
            noteSkippedStreakPrize(current);
            ackStreakCalendar(current);
          });
          json(response, 200, { state: await stateForToken(token) });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/streak/open") {
          const input = await readJson(request);
          const date = /^\d{4}-\d{2}-\d{2}$/.test(String(input.date || "")) ? String(input.date) : "";
          const ladderDay = Number.isInteger(Number(input.day)) && Number(input.day) > 0 ? Number(input.day) : 0;
          const opened = await store.withSession(token, async (current) => {
            const result = await openCalendarPrize(current);
            // A refused open still closes today's popup, so a reload does not keep offering it.
            if (!result || result.already) ackStreakCalendar(current);
            return result;
          });
          async function openCalendarPrize(current) {
            if (date) {
              // Localhost can open the election cell before 27 Oct. Production still requires that day.
              const preview = electionPreview && date === ELECTION_DAY && jerusalemDay(now()) !== ELECTION_DAY;
              if (!preview && date !== current.visitDay) return { already: true };
              // A bonus-day gift ends at Jerusalem midnight even if the app stayed open.
              if (!preview && bonusDayFor(date) && date !== jerusalemDay(now())) return { already: true };
              if (preview) {
                const reward = datePrizeFor(ELECTION_DAY);
                const acquiredBy = dateAcquiredBy(ELECTION_DAY);
                const existing = (current.instances || []).find((item) => item.acquiredBy === acquiredBy);
                if (!reward || existing?.seenAt || (current.visitDateClaims || []).includes(ELECTION_DAY)) return { already: true };
                const cards = await grantReward(current, reward, {
                  acquiredBy,
                  packPrefix: `date-${ELECTION_DAY}`,
                });
                if (!cards) return { already: true };
                current.visitDateClaims = [...new Set([...(current.visitDateClaims || []), ELECTION_DAY])];
                if (creditPrize(current, cards)) syncProgression(current, allCards, studioContent?.gameConfig?.progression, now());
                ackStreakCalendar(current);
                return { cards, reward };
              }
              const reward = datePrizeFor(date);
              if (!reward) return { already: true };
              const acquiredBy = dateAcquiredBy(date);
              const existing = (current.instances || []).find((item) => item.acquiredBy === acquiredBy);
              if (existing?.seenAt || (current.visitDateClaims || []).includes(dateClaimKey(date))) return { already: true };
              const cards = await grantPendingDatePrize(current);
              if (!cards) return { already: true };
              if (creditPrize(current, cards)) syncProgression(current, allCards, studioContent?.gameConfig?.progression, now());
              ackStreakCalendar(current);
              return { cards, reward };
            }
            if (!ladderDay) return { already: true };
            const rewardDay = calendarDay(current.visitStreak);
            if (ladderDay !== rewardDay) return { already: true };
            const reward = streakRewardForDay(rewardDay);
            if (!reward) return { already: true };
            // This run's prize only: an earlier run's same-day prize must not block it.
            let cards = currentRunStreakCards(current, rewardDay);
            if (cards.length && cards.every(({ seenAt }) => seenAt)) return { already: true };
            if (!cards.length) {
              // Claimed in the list but never granted in this run (old collision): grant it now.
              current.visitStreakClaims = (current.visitStreakClaims || []).filter((day) => day !== rewardDay);
              cards = await grantPendingStreakReward(current);
            }
            if (!cards?.length) return { already: true };
            if (creditPrize(current, cards)) syncProgression(current, allCards, { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel }, now());
            ackStreakCalendar(current);
            return { cards, reward };
          }
          if (!opened || opened.already) {
            json(response, 200, { already: true, state: await stateForToken(token) });
            return;
          }
          json(response, 200, {
            mode: opened.reward.kind === "pack" ? "streak-pack" : "streak-card",
            packId: date ? `date-open-${date}` : `streak-open-${ladderDay}`,
            cards: opened.cards,
            state: await stateForToken(token),
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/trades/notices/ack") {
          const input = await readJson(request);
          const ids = Array.isArray(input.ids) ? input.ids : input.id ? [input.id] : [];
          if (!ids.length) {
            json(response, 400, { error: "INVALID_TRADE_NOTICE" });
            return;
          }
          await store.withSession(token, (current) => {
            ackTradeNotices(current, ids);
          });
          json(response, 200, { state: await stateForToken(token) });
          return;
        }

        const tradeAccept = url.pathname.match(/^\/api\/trades\/([^/]+)\/accept$/);
        if (request.method === "POST" && tradeAccept) {
          const gate = await verifyTradeUnlocked(token);
          if (!gate.unlocked) {
            json(response, 403, { error: "TRADE_LOCKED_MIN_CARDS", owned: gate.owned, required: gate.required });
            return;
          }
          const input = await readJson(request).catch(() => ({}));
          const { TRADE_MESSAGES_HE } = await import("./trade-core.js");
          const currentTrade = (await store.listTrades(token)).find(({ tradeId }) => tradeId === tradeAccept[1]);
          const offeredIds = currentTrade?.offeredCardIds?.length
            ? currentTrade.offeredCardIds
            : (currentTrade?.offeredCardId ? [currentTrade.offeredCardId] : []);
          const wantedIds = currentTrade?.wantedCardIds?.length
            ? currentTrade.wantedCardIds
            : (currentTrade?.wantedCardId ? [currentTrade.wantedCardId] : []);
          const offeredFinishes = Object.fromEntries(offeredIds.map((cardId) => {
            const card = cardsById.get(cardId);
            return [cardId, card ? rarityTier(card) : "common"];
          }));
          const wantedFinishes = Object.fromEntries(wantedIds.map((cardId) => {
            const card = cardsById.get(cardId);
            return [cardId, card ? rarityTier(card) : "common"];
          }));
          const acceptMs = now();
          const trade = await store.acceptTrade({
            tradeId: tradeAccept[1],
            sessionToken: token,
            acceptedAt: new Date(acceptMs).toISOString(),
            offeredCardId: input.offeredCardId || null,
            wantedCardId: input.wantedCardId || null,
            offeredFinishes,
            wantedFinishes,
          });
          if (!trade || trade.ok === false) {
            json(response, 409, {
              error: trade?.code || "TRADE_NOT_ACCEPTABLE",
              messageHe: trade?.messageHe || TRADE_MESSAGES_HE.ACCEPT_FAILED,
            });
            return;
          }
          let moved = { receivedCardIds: [], givenCardIds: [] };
          try {
            moved = acceptDialogCards(trade);
          } catch {
            moved = {
              receivedCardIds: Array.isArray(trade.receivedCardIds) ? trade.receivedCardIds : [],
              givenCardIds: Array.isArray(trade.givenCardIds) ? trade.givenCardIds : [],
            };
          }
          let trades = [];
          let state = null;
          try {
            trades = await store.listTrades(token, { tradeUnlockLevel });
          } catch {
            /* Display-only. The accept already transferred cards. */
          }
          try {
            state = await stateForToken(token);
          } catch {
            /* Display-only. The accept already transferred cards. */
          }
          json(response, 200, {
            trade: {
              ...(currentTrade || {}),
              ...trade,
              ...moved,
            },
            receivedCardIds: moved.receivedCardIds,
            givenCardIds: moved.givenCardIds,
            trades,
            state,
            simulated: false,
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/recycle") {
          const input = await readJson(request);
          const cardId = String(input.cardId || "");
          const card = cardsById.get(cardId);
          if (!card) {
            json(response, 400, { error: "INVALID_CARD" });
            return;
          }
          if (card.walkout?.kind === "promo") {
            json(response, 409, { error: "PROMO_NOT_RECYCLABLE", messageHe: "קלף פרומו לא ניתן למיחזור." });
            return;
          }
          const bucket = rarityBucket(card);
          if (!bucket) {
            json(response, 400, { error: "RECYCLE_NOT_RATED" });
            return;
          }
          const pool = allCards.filter((candidate) =>
            rarityBucket(candidate) === bucket && cardIsPackPullable(candidate));
          if (!pool.length) {
            json(response, 409, { error: "NO_CARD_FOR_RARITY" });
            return;
          }
          const recycled = await store.withSession(token, async (current) => {
            const reserved = typeof store.reservedOfferCopiesFor === "function"
              ? await store.reservedOfferCopiesFor(token, cardId, new Date(now()).toISOString())
              : 0;
            if (plainCopyCount(current, cardId) - reserved < RECYCLE_COPIES) {
              return { error: "NOT_ENOUGH_COPIES" };
            }
            if (!spendPlainCopies(current, cardId, RECYCLE_COPIES)) {
              return { error: "NOT_ENOUGH_COPIES" };
            }
            const pull = generateIdlePull(idlePullOptions(pool, grantedCopyCounts(current), 0));
            const instance = await grantCard(current, pull, {
              acquiredBy: "recycle",
              pulledAt: new Date(now()).toISOString(),
              warehouse: false,
            });
            // One card for three, opened on the spot: it never waits in the warehouse as a pack.
            creditPrize(current, [instance]);
            syncProgression(current, allCards, { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel }, now());
            current.eventCounts ??= {};
            current.eventCounts.card_recycled = (Number(current.eventCounts.card_recycled) || 0) + 1;
            return { instance };
          });
          if (!recycled) {
            json(response, 401, { error: "INVALID_SESSION" });
            return;
          }
          if (recycled.error) {
            json(response, 409, { error: recycled.error });
            return;
          }
          json(response, 200, {
            spentCardId: cardId,
            granted: recycled.instance,
            state: await stateForToken(token),
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/debug/reset-pack") {
          if (!debugRequest) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          await store.withSession(token, (current) => {
            current.nextDailyAt = null;
          });
          json(response, 200, await stateForToken(token));
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/debug/clear-open-trades") {
          if (!debugRequest) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const cleared = await store.clearOpenTradesDebug?.(new Date(now()).toISOString());
          json(response, 200, { cleared: cleared?.cleared ?? 0, trades: await store.listTrades(token) });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/debug/unlock-card") {
          if (!(await studioRequest())) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const input = await readJson(request);
          const card = cardsById.get(String(input.cardId || ""));
          if (!card) {
            json(response, 400, { error: "INVALID_CARD" });
            return;
          }
          await store.withSession(token, async (current) => {
            if (current.inventory[card.id] && !input.allowDuplicate) return;
            if (!input.allowDuplicate) {
              const unseenId = (current.unseenPulls || []).find((id) =>
                current.instances.some((item) => item.instanceId === id && item.cardId === card.id));
              if (unseenId) {
                const credited = creditSeenInstances(current, [unseenId], new Date(now()).toISOString());
                if (credited.credited) {
                  syncProgression(current, allCards, { ...(studioContent?.gameConfig?.progression || {}), tradeUnlockLevel }, now());
                }
                return;
              }
            }
            await grantCard(current, { cardId: card.id, finish: card.rarity }, {
              acquiredBy: "debug-unlock",
              pulledAt: new Date(now()).toISOString(),
              creditNow: true,
            });
          });
          json(response, 200, await stateForToken(token));
          return;
        }

        const eventPull = url.pathname.match(/^\/api\/events\/([^/]+)\/pull$/);
        if (request.method === "POST" && eventPull) {
          const event = events.events.find(({ id }) => id === eventPull[1]);
          const current = now();
          if (!event || event.status === "blocked" || Date.parse(event.opensAt) > current || current > Date.parse(event.closesAt)) {
            json(response, 404, { error: "EVENT_NOT_ACTIVE" });
            return;
          }
          if (eventReward(event) === "pull") {
            const claimed = await claimEventPull(token, event);
            json(response, claimed.status, claimed.body);
            return;
          }
          const dayKey = eventClaimKey(event, current);
          const result = await store.withSession(token, (currentSession) => {
            currentSession.eventClaims ??= {};
            currentSession.eventClaims[event.id] ??= {};
            if (currentSession.eventClaims[event.id][dayKey]) {
              return { status: 409, body: { error: "EVENT_ALREADY_CLAIMED" } };
            }
            const pool = (event.cardIds || []).map((id) => cardsById.get(id)).filter(Boolean);
            if (!pool.length) return { status: 500, body: { error: "EMPTY_EVENT" } };
            const unowned = pool.filter((card) => !regularCopyCount(currentSession, card.id));
            const card = (unowned.length ? unowned : pool)[rng((unowned.length ? unowned : pool).length)];
            const pulledAt = new Date(current).toISOString();
            const instance = {
              instanceId: randomUUID(),
              cardId: card.id,
              finish: "Promotion",
              pulledAt,
              isNew: !regularCopyCount(currentSession, card.id),
              acquiredBy: "event",
            };
            currentSession.inventory[card.id] = (currentSession.inventory[card.id] ?? 0) + 1;
            currentSession.instances.push(instance);
            currentSession.eventClaims[event.id][dayKey] = card.id;
            return {
              status: 201,
              body: { packId: `event-${event.id}-${dayKey}`, mode: "event", pulledAt, nextDailyAt: null, cards: [instance] },
            };
          });
          json(response, result.status, result.body);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/studio/content") {
          if (!(await studioRequest()) || !studioContent) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const input = await readJson(request);
          const member = studioContent.members.find((candidate) => candidate.id === input.memberId);
          const card = member?.quoteSlots.find((candidate) => candidate.id === input.cardId);
          if (!member || !card || !input.patch || typeof input.patch !== "object" || Array.isArray(input.patch)) {
            json(response, 400, { error: "INVALID_STUDIO_PATCH" });
            return;
          }
          const allowed = new Set(["publicationState", "quote", "editorial", "art", "review"]);
          for (const key of Object.keys(input.patch)) {
            if (!allowed.has(key)) {
              json(response, 400, { error: "INVALID_STUDIO_FIELD", field: key });
              return;
            }
          }
          if (input.patch.publicationState) card.publicationState = String(input.patch.publicationState);
          for (const key of ["quote", "editorial", "art", "review"]) {
            if (input.patch[key] && typeof input.patch[key] === "object" && !Array.isArray(input.patch[key])) {
              card[key] = { ...card[key], ...input.patch[key] };
            }
          }
          if (input.memberPatch?.identityReference && typeof input.memberPatch.identityReference === "object") {
            const identityReference = {};
            for (const key of ["url", "license", "status"]) {
              if (key in input.memberPatch.identityReference) {
                identityReference[key] = String(input.memberPatch.identityReference[key]);
              }
            }
            member.identityReference = { ...member.identityReference, ...identityReference };
          }
          card.review = {
            ...card.review,
            revision: Number(card.review?.revision || 0) + 1,
            updatedAt: new Date(now()).toISOString(),
          };
          studioContent.generatedAt = new Date(now()).toISOString();
          const runtimeCard = publishStudioCard(member, card);
          if (studioContentPath && !databaseUrl) {
            await writeJsonAtomic(studioContentPath, studioContent);
            await writeJsonAtomic(cardsPath, cards);
          }
          await persistStudioConfig();
          json(response, 200, {
            memberId: member.id,
            identityReference: member.identityReference,
            card,
            runtimeCard,
            removedCardId: runtimeCard ? null : card.id,
            saved: true,
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/studio/specials") {
          if (!(await studioRequest()) || !specialsPath) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const input = await readJson(request);
          const card = specials.cards?.find((candidate) => candidate.id === input.cardId);
          if (!card || !input.patch || typeof input.patch !== "object" || Array.isArray(input.patch)) {
            json(response, 400, { error: "INVALID_SPECIAL_PATCH" });
            return;
          }
          const allowed = new Set([
            "displayText",
            "originalText",
            "date",
            "sourceUrl",
            "sourceTitle",
            "context",
            "scene",
            "flavor",
            "artKey",
            "contentStatus",
          ]);
          for (const [key, value] of Object.entries(input.patch)) {
            if (!allowed.has(key) || typeof value !== "string") {
              json(response, 400, { error: "INVALID_SPECIAL_FIELD", field: key });
              return;
            }
            card[key] = value.trim();
          }
          const existing = cardsById.get(card.id);
          if (!existing?.eventOnly) {
            json(response, 409, { error: "SPECIAL_RUNTIME_CARD_MISSING" });
            return;
          }
          Object.assign(existing, runtimeSpecialCard(card, specials));
          specials.updatedAt = new Date(now()).toISOString();
          await writeJsonAtomic(specialsPath, specials);
          json(response, 200, { card, runtimeCard: existing, saved: true });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/presentation/content") {
          if (!debugRequest || !presentationContentPath) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const input = await readJson(request);
          if (!input.fields || typeof input.fields !== "object" || Array.isArray(input.fields)) {
            json(response, 400, { error: "INVALID_PRESENTATION_FIELDS" });
            return;
          }
          const entries = Object.entries(input.fields);
          if (entries.length > 500 || entries.some(([key, value]) =>
            !/^s\d{2}-t\d{3}$/.test(key) || typeof value !== "string" || value.length > 2000)) {
            json(response, 400, { error: "INVALID_PRESENTATION_FIELDS" });
            return;
          }
          presentationContent = {
            schemaVersion: 1,
            deckId: "poc-response",
            updatedAt: new Date(now()).toISOString(),
            fields: Object.fromEntries(entries),
          };
          await writeJsonAtomic(presentationContentPath, presentationContent);
          json(response, 200, presentationContent);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/studio/config") {
          if (!(await studioRequest()) || !studioContent) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const input = await readJson(request);
          if (!validRevealTiming(input.revealTiming) || !validVisualConfig(input.visual) || !validProgressionPatch(input.progression) || !validReleaseSets(input.releaseSets) || !validPackConfig(input.pack) || !validAvatarUnlocks(input.avatars, avatarCatalog.avatars)) {
            json(response, 400, { error: "INVALID_GAME_CONFIG" });
            return;
          }
          const releaseIds = (studioContent.gameConfig.releaseSets || []).map(({ id }) => id);
          studioContent.gameConfig = {
            ...studioContent.gameConfig,
            revealTiming: normalizeRevealTiming(input.revealTiming ?? studioContent.gameConfig?.revealTiming),
            visual: normalizeVisualConfig(input.visual ?? studioContent.gameConfig?.visual),
            progression: {
              ...studioContent.gameConfig.progression,
              releaseLevelIncrements: {
                ...(studioContent.gameConfig.progression?.releaseLevelIncrements || {}),
                ...(input.progression?.releaseLevelIncrements || {}),
              },
              thresholdExponent: input.progression?.thresholdExponent
                ?? studioContent.gameConfig.progression?.thresholdExponent,
              rankNames: input.progression?.rankNames
                ? input.progression.rankNames.map((name) => name.trim())
                : studioContent.gameConfig.progression?.rankNames,
              grantLevelReward: input.progression?.grantLevelReward
                ?? studioContent.gameConfig.progression?.grantLevelReward,
              numberedSets: input.progression?.numberedSets
                ? normalizeNumberedSets(input.progression.numberedSets, releaseIds)
                : studioContent.gameConfig.progression?.numberedSets,
              numberedCopiesByRarity: input.progression?.numberedCopiesByRarity !== undefined
                ? normalizeNumberedCopiesByRarity(input.progression.numberedCopiesByRarity)
                : studioContent.gameConfig.progression?.numberedCopiesByRarity,
              numberedEvery: input.progression?.numberedEvery !== undefined
                ? normalizeNumberedEvery(input.progression.numberedEvery)
                : normalizeNumberedEvery(studioContent.gameConfig.progression?.numberedEvery),
              reward: input.progression?.reward ?? studioContent.gameConfig.progression?.reward,
            },
            releaseSets: mergeReleaseSets(studioContent.gameConfig.releaseSets, input.releaseSets),
            pack: mergePackConfig(studioContent.gameConfig.pack, input.pack),
          };
          if (input.avatars) {
            const unlocks = new Map(input.avatars.map((avatar) => [avatar.id, avatar.unlockLevel]));
            avatarCatalog = {
              ...avatarCatalog,
              avatars: (avatarCatalog.avatars || []).map((avatar) => (
                unlocks.has(avatar.id) ? { ...avatar, unlockLevel: unlocks.get(avatar.id) } : avatar
              )),
            };
          }
          studioContent.generatedAt = new Date(now()).toISOString();
          applyReleaseSets();
          await persistStudioConfig();
          json(response, 200, publicGameConfig());
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/studio/achievements") {
          if (!(await studioRequest()) || !achievementsPath) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const input = await readJson(request);
          const next = Array.isArray(input.achievements) ? input.achievements : null;
          if (!next || !next.every((item) => item?.id && item.rule)) {
            json(response, 400, { error: "INVALID_ACHIEVEMENTS" });
            return;
          }
          achievementCatalog = {
            schemaVersion: 1,
            achievements: next.map(normalizeAchievementDefinition),
          };
          await writeJsonAtomic(achievementsPath, achievementCatalog);
          json(response, 200, achievementCatalog);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/studio/events") {
          if (!(await studioRequest()) || !eventsPath) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const input = await readJson(request);
          const next = Array.isArray(input.events) ? input.events : null;
          if (!next || !next.every((item) => item?.id && item.nameHe && item.opensAt && item.closesAt)) {
            json(response, 400, { error: "INVALID_EVENTS" });
            return;
          }
          events.events = next.map((item) => ({
            id: String(item.id),
            nameHe: String(item.nameHe).slice(0, 64),
            descriptionHe: String(item.descriptionHe || "").slice(0, 240),
            status: ["active", "blocked", "scheduled"].includes(item.status) ? item.status : "blocked",
            opensAt: String(item.opensAt),
            closesAt: String(item.closesAt),
            timezone: item.timezone || "Asia/Jerusalem",
            cardIds: Array.isArray(item.cardIds) ? item.cardIds.map(String) : [],
            ...(item.reward === "pull" ? { reward: "pull" } : {}),
            ...(item.claim === "once" ? { claim: "once" } : {}),
            ...(item.tickerHe ? { tickerHe: String(item.tickerHe).slice(0, 160) } : {}),
            ...(item.claimedTickerHe ? { claimedTickerHe: String(item.claimedTickerHe).slice(0, 160) } : {}),
          }));
          await writeJsonAtomic(eventsPath, events);
          json(response, 200, events);
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/packs/demo") {
          if (!debugRequest || !demoPack) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const pulledAt = new Date(now()).toISOString();
          json(response, 200, {
            packId: `demo-${demoPack.id}`,
            mode: "demo",
            label: demoPack.label,
            description: demoPack.description,
            pulledAt,
            nextDailyAt: null,
            cards: demoPack.cards.map((configured, index) => ({
              instanceId: `demo-${index + 1}-${configured.cardId}`,
              cardId: configured.cardId,
              finish: configured.finish,
              pulledAt,
              isNew: false,
            })),
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/packs/bibi-demo") {
          if (!debugRequest || !demoPack) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          const bibiCards = ["LIK-M01-Q01", "LIK-M01-Q02", "LIK-M01-Q03"].map((cardId) => cardsById.get(cardId));
          if (bibiCards.some((card) => !card)) {
            json(response, 500, { error: "BIBI_DEBUG_CARD_MISSING" });
            return;
          }
          const pulledAt = new Date(now()).toISOString();
          const configuredCards = [
            ...bibiCards.map((card) => ({ cardId: card.id, finish: rarityTier(card) })),
            ...demoPack.cards.filter(({ finish }) => finish === "Common").slice(0, 2),
            ...demoPack.cards.filter(({ finish }) => finish === "Uncommon").slice(0, 1),
          ];
          const pack = await store.withSession(token, (current) => {
            const instances = configuredCards.map((configured) => {
              const isNew = !current.inventory[configured.cardId];
              current.inventory[configured.cardId] = (current.inventory[configured.cardId] ?? 0) + 1;
              const instance = {
                instanceId: randomUUID(),
                cardId: configured.cardId,
                finish: configured.finish,
                pulledAt,
                isNew,
                acquiredBy: "bibi-debug-pack",
              };
              current.instances.push(instance);
              return instance;
            });
            return {
            packId: `bibi-demo-${now()}`,
            mode: "bibi-demo",
            label: "חבילת ביבי לבדיקה",
            description: "חבילת בדיקה בהרכב 3 נפוצים, 2 לא נפוצים ונדיר אחד.",
            pulledAt,
            nextDailyAt: null,
              cards: instances,
            };
          });
          json(response, 201, {
            ...pack,
            state: await stateForToken(token),
          });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/events") {
          const input = await readJson(request);
          if (!CLIENT_EVENTS.has(input.type)) {
            json(response, 400, { error: "INVALID_EVENT" });
            return;
          }
          if (input.cardId && !cardsById.has(input.cardId)) {
            json(response, 400, { error: "INVALID_CARD" });
            return;
          }
          if (["back_completed", "share_created"].includes(input.type) && !session.inventory[input.cardId]) {
            json(response, 403, { error: "CARD_NOT_OWNED" });
            return;
          }
          if (input.type === "gift_preview_created" && regularCopyCount(session, input.cardId) < 2) {
            json(response, 403, { error: "DUPLICATE_REQUIRED" });
            return;
          }
          const event = {
            eventId: randomUUID(),
            type: input.type,
            sessionToken: token,
            cardId: input.cardId ?? null,
            packId: input.packId ?? null,
            referralCode: String(input.referralCode ?? "").slice(0, 64) || null,
            recordedAt: new Date(now()).toISOString(),
          };
          await store.recordEvent(event);
          json(response, 201, { recorded: true, eventId: event.eventId });
          return;
        }

        if (request.method === "POST" && url.pathname === "/api/packs/daily") {
          const result = await store.idempotent(
            token,
            idempotencyKey(request),
            url.pathname,
            async () => {
              const packResult = await store.withSession(token, (current) => {
                const pulledAtMs = now();
                const nextAtMs = current.nextDailyAt ? Date.parse(current.nextDailyAt) : 0;
                if (nextAtMs > pulledAtMs) {
                  return {
                    status: 429,
                    body: { error: "PACK_NOT_READY", nextDailyAt: current.nextDailyAt },
                  };
                }

                const generated = generatePack({
                  cards,
                  inventory: current.inventory,
                  dryPacks: current.dryPacks,
                  packCount: current.packCount,
                  rng,
                });
                const pulledAt = new Date(pulledAtMs).toISOString();
                const nextDailyAt = new Date(pulledAtMs + DAY_MS).toISOString();
                const packId = randomUUID();
                let newCards = 0;
                const instances = generated.map((pull) => {
                  const isNew = !current.inventory[pull.cardId];
                  if (isNew) newCards += 1;
                  current.inventory[pull.cardId] = (current.inventory[pull.cardId] ?? 0) + 1;
                  const instance = {
                    instanceId: randomUUID(),
                    cardId: pull.cardId,
                    finish: pull.finish,
                    pulledAt,
                    isNew,
                  };
                  current.instances.push(instance);
                  return instance;
                });

                current.nextDailyAt = nextDailyAt;
                current.packCount += 1;
                current.dryPacks = newCards ? 0 : current.dryPacks + 1;
                const pack = { packId, pulledAt, nextDailyAt, cards: instances };
                current.packs.push(pack);
                current.packs = current.packs.slice(-20);
                current.instances = keepRecentInstances(current.instances);
                return { status: 201, body: pack };
              });

              if (!packResult) return { status: 401, body: { error: "INVALID_SESSION" } };
              if (packResult.status === 201) {
                await Promise.all([
                  store.incrementFaction(store.getSession(token)?.factionId),
                  store.recordEvent({
                    eventId: randomUUID(),
                    type: "pack_opened",
                    sessionToken: token,
                    cardId: null,
                    packId: packResult.body.packId,
                    referralCode: null,
                    recordedAt: packResult.body.pulledAt,
                  }),
                ]);
                return {
                  ...packResult,
                  body: { ...packResult.body, state: stateFor(store.getSession(token)) },
                };
              }
              return packResult;
            },
          );
          if (result.replayed) response.setHeader("idempotency-replayed", "true");
          json(response, result.status, result.body);
          return;
        }

        json(response, 404, { error: "NOT_FOUND" });
        return;
      }

      if ((request.method === "GET" || request.method === "HEAD") && url.pathname.startsWith("/share/")) {
        const shareSlug = decodeURIComponent(url.pathname.slice("/share/".length).replace(/\.html$/, ""));
        if (shareSlug === "binder") {
          serveBinderShareLanding(request, response);
          return;
        }
        if (shareSlug.startsWith("u/")) {
          const slug = normalizePublicBinderSlug(shareSlug.slice(2));
          const owner = slug ? await store.getPublicBinder(slug) : null;
          if (!owner) {
            json(response, 404, { error: "NOT_FOUND" });
            return;
          }
          servePlayerBinderShareLanding(request, response, publicBinderView(owner));
          return;
        }
        const cardId = shareSlug;
        const card = cardsById.get(cardId);
        if (!card) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        serveShareLanding(request, response, card, {
          ref: url.searchParams.get("ref"),
          gift: url.searchParams.has("gift"),
        });
        return;
      }

      if (url.pathname.startsWith("/design-assets/")) {
        await serveFile(request, response, assetsDir, url.pathname.slice("/design-assets/".length));
        return;
      }

      if (url.pathname.startsWith("/generated-art/")) {
        await serveFile(request, response, path.join(dataDir, "generated-art"), url.pathname.slice("/generated-art/".length));
        return;
      }

      if (docsDir && url.pathname.startsWith("/project-docs/")) {
        if (!debugRequest) {
          json(response, 404, { error: "NOT_FOUND" });
          return;
        }
        await serveFile(request, response, docsDir, url.pathname.slice("/project-docs/".length));
        return;
      }

      const relative = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      await serveFile(request, response, publicDir, relative);
    } catch (error) {
      console.error(JSON.stringify({
        level: "error",
        requestId,
        method: request.method,
        path: request.url,
        message: error.message,
        stack: process.env.NODE_ENV === "production" ? undefined : error.stack,
      }));
      if (!response.headersSent) {
        json(response, error?.message === "REQUEST_TOO_LARGE" ? 413 : 500, {
          error: error?.message === "REQUEST_TOO_LARGE" ? "REQUEST_TOO_LARGE" : "SERVER_ERROR",
        });
      } else response.end();
    }
  };
  if (holderWarm) store.refreshCardHolderSnapshot().catch(() => {});
  if (holderSyncMs > 0) {
    const holderTimer = setInterval(() => {
      store.refreshCardHolderSnapshot().catch(() => {});
    }, holderSyncMs);
    holderTimer.unref?.();
  }
  return store.withRequest
    ? (request, response) => store.withRequest(() => handleRequest(request, response))
    : handleRequest;
}

export { CARD_HOLDER_SYNC_MS, DAY_MS, IDLE_BACKLOG_CAP, IDLE_INTERVAL_MS, IDLE_PACK_SIZE, IDLE_STARTER_READY, LEVEL_RATIOS, RANK_TITLES };
