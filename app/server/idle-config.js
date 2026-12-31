/** A pack of three cards every six hours; up to four packs wait. Counts are in cards. */
export const IDLE_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const IDLE_PACK_SIZE = 3;
export const IDLE_BACKLOG_CAP = 4 * IDLE_PACK_SIZE;
export const IDLE_STARTER_READY = IDLE_PACK_SIZE;

/**
 * Rarity odds of each card in a timed pack, in opening order. Together with the set weights they keep
 * every Common in rotation easier to pull than every Uncommon, and every Uncommon than every Rare,
 * across sets too. Refit both with scripts/fit-pack-odds.mjs whenever the rotation changes.
 */
export const IDLE_PACK_SLOTS = Object.freeze([
  Object.freeze({ Common: 100, Uncommon: 0, Rare: 0 }),
  Object.freeze({ Common: 76, Uncommon: 24, Rare: 0 }),
  Object.freeze({ Common: 0, Uncommon: 63, Rare: 37 }),
]);

export function publicIdleConfig() {
  return {
    intervalMs: IDLE_INTERVAL_MS,
    capacity: IDLE_BACKLOG_CAP,
    starterReady: IDLE_STARTER_READY,
    packSize: IDLE_PACK_SIZE,
  };
}

export function isIdleColdStart(session) {
  return (session.idlePullCount || 0) === 0
    && !(session.unseenPulls || []).length
    && !(session.preparedPulls || []).length
    && !session.nextIdleAt;
}

export function applyIdleStarterReady(preparedPulls, currentMs, scheduleAt) {
  const dueCount = preparedPulls.filter((pull) => Date.parse(pull.availableAt) <= currentMs).length;
  if (dueCount >= IDLE_STARTER_READY) return scheduleAt;
  let packs = 0;
  preparedPulls.forEach((pull, index) => {
    packs = Math.floor(index / IDLE_PACK_SIZE);
    pull.availableAt = new Date(currentMs + packs * IDLE_INTERVAL_MS).toISOString();
  });
  return currentMs + (packs + 1) * IDLE_INTERVAL_MS;
}

/**
 * Rule (Guy, #64): opening a card while the warehouse is at the cap restarts the timed-pack clock at
 * a fresh interval from the open, with no instant payout for time that passed while full. The
 * schedule kept ticking while full (the slot after the one that filled the warehouse stays at its
 * original time), so leaving the cap re-bases every prepared slot: the first lands exactly
 * intervalMs after currentMs and the rest keep their spacing. This applies whether the next slot
 * was already overdue (8 -> 7 -> 8) or still in the future (the 2h15m-instead-of-3h report).
 * Returns true when the schedule moved.
 */
export function resumeIdleClockAfterCap(session, currentMs, intervalMs = IDLE_INTERVAL_MS) {
  const prepared = (session.preparedPulls || []).filter((pull) => Number.isFinite(Date.parse(pull?.availableAt)));
  const scheduled = Date.parse(session.nextIdleAt);
  const times = prepared.map((pull) => Date.parse(pull.availableAt));
  if (Number.isFinite(scheduled)) times.push(scheduled);
  const target = currentMs + intervalMs;
  if (!times.length) {
    session.nextIdleAt = new Date(target).toISOString();
    return true;
  }
  const earliest = Math.min(...times);
  const shift = target - earliest;
  if (shift === 0) return false;
  for (const pull of prepared) pull.availableAt = new Date(Date.parse(pull.availableAt) + shift).toISOString();
  session.nextIdleAt = new Date((Number.isFinite(scheduled) ? scheduled : earliest) + shift).toISOString();
  return true;
}
