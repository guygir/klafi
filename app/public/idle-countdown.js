/** Mirrors server/idle-config.js: a pack of three cards every six hours, up to four packs (counted in cards). */
export const IDLE_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const IDLE_PACK_SIZE = 3;
export const IDLE_BACKLOG_CAP = 4 * IDLE_PACK_SIZE;
export const IDLE_FULL_COPY = "אין מקום לאגור עוד חבילות. אתם לא יודעים שהנדל״ן יקר פה?";
export const HOME_SETTLE_HINT = "(רגע, אני טוען… אולי מגיע לכם עוד?)";

export function timeUntil(iso, now = Date.now()) {
  if (!iso) return 0;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, at - now);
}

export function parseIdleTime(iso) {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? at : null;
}

function knownIdleTimes(serverState) {
  const times = [];
  for (const pull of serverState?.preparedPulls || []) {
    const at = parseIdleTime(pull?.availableAt);
    if (at != null) times.push(at);
  }
  const scheduled = parseIdleTime(serverState?.nextIdleAt);
  if (scheduled != null) times.push(scheduled);
  return times.sort((left, right) => left - right);
}

export function idleIntervalMs(serverState) {
  const configured = Number(serverState?.idleIntervalMs);
  return configured > 0 ? configured : IDLE_INTERVAL_MS;
}

export function nextCollectionAt(serverState, now = Date.now(), intervalMs = idleIntervalMs(serverState)) {
  const times = knownIdleTimes(serverState);
  const future = times.filter((at) => at > now);
  if (future[0]) return future[0];
  const latest = times.at(-1);
  if (latest != null) {
    const safeInterval = Math.max(1, Number(intervalMs) || IDLE_INTERVAL_MS);
    const steps = Math.floor((now - latest) / safeInterval) + 1;
    return latest + steps * safeInterval;
  }
  return now + intervalMs;
}

export function nextCollectionRemaining(serverState, now = Date.now(), intervalMs = idleIntervalMs(serverState)) {
  return Math.max(0, nextCollectionAt(serverState, now, intervalMs) - now);
}

export function idleScheduleIsDue(serverState, now = Date.now()) {
  const times = knownIdleTimes(serverState);
  if (!times.length) return true;
  return times.some((at) => at <= now);
}

export function formatCountdown(milliseconds) {
  const seconds = Math.max(1, Math.ceil(Math.max(0, milliseconds) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

/**
 * Display-only count of waiting cards: the last server count plus the timed slots that came due
 * since that state, up to the cap. Mirrors the server settle (server/app.js settleIdleSession):
 * prepared packs land whole, in time order, while the warehouse is below the cap; past the last
 * known pack, packs continue every interval. A full warehouse accrues nothing (its clock restarts only
 * when a card is opened, resumeIdleClockAfterCap), so a full count stays as it is.
 * Never stored and never used to open: the open button, the settle hint and the instant-open
 * fast path still read the server count and a real settle.
 */
export function predictedUnseenCount(serverState, { idleQueueLength = 0, now = Date.now() } = {}) {
  const unseen = Math.max(0, Number(serverState?.unseenCount ?? idleQueueLength) || 0);
  const cap = Number(serverState?.idleCapacity) > 0 ? Number(serverState.idleCapacity) : IDLE_BACKLOG_CAP;
  if (unseen >= cap) return unseen;
  const intervalMs = idleIntervalMs(serverState);
  const prepared = (serverState?.preparedPulls || [])
    .map((pull) => parseIdleTime(pull?.availableAt))
    .filter((at) => at != null)
    .sort((left, right) => left - right);
  const scheduled = parseIdleTime(serverState?.nextIdleAt);
  const times = prepared.length ? prepared : scheduled != null ? [scheduled] : [];
  // A state cached before packs (no idlePackSize) counts one card per slot.
  const packSize = Math.max(1, Number(serverState?.idlePackSize) || 1);
  let count = unseen;
  for (const at of new Set(times)) {
    if (count >= cap || at > now) return count;
    count += prepared.length ? prepared.filter((time) => time === at).length : packSize;
  }
  const last = times.at(-1);
  if (last == null) return count;
  for (let at = last + intervalMs; at <= now && count < cap; at += intervalMs) count += packSize;
  return count;
}

/**
 * The waiting cards one press opens: always a pack. The cards of a pack, timed or a prize, share
 * acquiredBy and the exact time it landed. Cards left on their own (from the game before packs) open
 * together in threes, so nobody sees a pack count with loose cards beside it.
 */
export function packOf(first, cards = []) {
  if (!first) return [];
  const sameDrop = (left, right) => Boolean(left?.acquiredBy && left.pulledAt) && left.acquiredBy === right?.acquiredBy && left.pulledAt === right.pulledAt;
  const drop = (card) => (cards || []).filter((other) => other?.instanceId === card.instanceId || sameDrop(card, other));
  const own = drop(first);
  const pool = own.length > 1 ? own : (cards || []).filter((card) => card && drop(card).length === 1);
  const at = pool.findIndex(({ instanceId }) => instanceId === first.instanceId);
  if (at < 0) return [first];
  const start = at - (at % IDLE_PACK_SIZE);
  return pool.slice(start, start + IDLE_PACK_SIZE);
}

/** How many packs wait. Cards the server counted that are not in the list yet count as packs of the usual size. */
export function waitingPacks(cards = [], unseenCount = cards.length) {
  const waiting = Math.max(0, Number(unseenCount) || 0);
  const listed = (cards || []).slice(0, waiting);
  const opened = new Set();
  let packs = 0;
  for (const card of listed) {
    if (opened.has(card)) continue;
    for (const each of packOf(card, listed)) opened.add(each);
    packs += 1;
  }
  return packs + Math.ceil((waiting - listed.length) / IDLE_PACK_SIZE);
}

function waitingTitle(packs) {
  return packs === 1 ? "יש לכם חבילה שמחכה." : `יש לכם ${packs} חבילות שמחכות.`;
}

export function idleCountdownCopy({ serverState, idleQueueLength = 0, now = Date.now(), predictedUnseen = null } = {}) {
  const intervalMs = idleIntervalMs(serverState);
  const remaining = nextCollectionRemaining(serverState, now, intervalMs);
  const unseen = serverState?.unseenCount ?? idleQueueLength;
  const cap = serverState?.idleCapacity ?? IDLE_BACKLOG_CAP;
  const full = unseen >= cap;
  const needsSettle = !full && idleScheduleIsDue(serverState, now);
  // A predicted full warehouse shows the full copy, but the settle is still needed and asked for.
  const shownFull = full || (Number(predictedUnseen) || 0) >= cap;
  if (shownFull) {
    return {
      remaining: 0,
      unseen,
      cap,
      full: true,
      text: IDLE_FULL_COPY,
      hidden: false,
      isClock: false,
      isFull: true,
      needsSettle,
    };
  }
  const clockRemaining = remaining > 0 ? remaining : intervalMs;
  return {
    remaining: clockRemaining,
    unseen,
    cap,
    full: false,
    text: `הבאה בעוד ${formatCountdown(clockRemaining)}`,
    hidden: false,
    isClock: true,
    isFull: false,
    needsSettle,
  };
}

/** The settle hint is only for a due warehouse that is still being asked. Failure and a full warehouse clear it. */
export function homeSettleHint({ needsSettle = false, suppressed = false } = {}) {
  if (suppressed || !needsSettle) return "";
  return HOME_SETTLE_HINT;
}

export function homeIdleReadyCopy({ unseenCount = 0, available = unseenCount > 0, awaitingSettle = false, waiting = waitingPacks([], unseenCount) } = {}) {
  return {
    title: unseenCount > 0 ? waitingTitle(waiting) : "החבילה הבאה בדרך.",
    lede: available ? "בכל חבילה שלושה קלפים." : "כל שש שעות מגיעה חבילה של שלושה קלפים.",
    action: available ? "פתיחת חבילה" : "ממשיכים לאסוף",
    settleHint: awaitingSettle ? HOME_SETTLE_HINT : "",
  };
}

export function applyIdleCountdown(el, view) {
  if (!el) return view;
  el.textContent = view.text;
  el.hidden = view.hidden;
  el.classList.toggle("is-clock", view.isClock);
  el.classList.toggle("is-full", view.isFull);
  return view;
}

/**
 * Display-only mirror of the server's resumeIdleClockAfterCap (server/idle-config.js): when an
 * open takes the warehouse below the cap, the clock restarts at a fresh interval from now, whether
 * the next slot was overdue or still in the future. Used for the instant local count until the
 * seen ack's server state replaces it.
 */
export function resumeClockAfterCap(serverState, now = Date.now()) {
  if (!serverState) return serverState;
  const intervalMs = idleIntervalMs(serverState);
  const times = knownIdleTimes(serverState);
  const shift = times.length ? now + intervalMs - times[0] : 0;
  const move = (iso) => new Date(parseIdleTime(iso) + shift).toISOString();
  const scheduled = parseIdleTime(serverState.nextIdleAt);
  return {
    ...serverState,
    preparedPulls: (serverState.preparedPulls || []).map((pull) => (parseIdleTime(pull?.availableAt) == null ? pull : { ...pull, availableAt: move(pull.availableAt) })),
    nextIdleAt: times.length && scheduled != null ? move(serverState.nextIdleAt) : new Date(now + intervalMs).toISOString(),
  };
}
