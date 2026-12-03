export const TODAY_PULSE_MIN_USERS = 5;
export const TODAY_PULSE_MIN_PACKS = 8;
export const TODAY_PULSE_REFRESH_MS = 15 * 60 * 1000;
export const TODAY_PULSE_QUIET_COPY = "המחסן ממשיך לאסוף חבילות גם עכשיו";

export function jerusalemDayKey(ms = Date.now()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(ms));
}

export function todayPulseCopy(pulse) {
  const packs = Number(pulse?.packs) || 0;
  const users = Number(pulse?.users) || 0;
  // Quiet-launch gate: never print a tiny crowd. Packs-granted (not cards opened)
  // so players who hit the 8-pack cap still count for the day.
  if (users >= TODAY_PULSE_MIN_USERS && packs >= TODAY_PULSE_MIN_PACKS) {
    return `היום ניתנו ${packs} חבילות ל־${users} שחקנים`;
  }
  return "";
}

export function countTodayPulse(sessions, day = jerusalemDayKey()) {
  let packs = 0;
  const users = new Set();
  for (const [token, session] of Object.entries(sessions || {})) {
    let granted = 0;
    for (const instance of session?.instances || []) {
      if (instance?.acquiredBy !== "idle" || !instance.pulledAt) continue;
      const pulled = Date.parse(instance.pulledAt);
      if (!Number.isFinite(pulled)) continue;
      if (jerusalemDayKey(pulled) !== day) continue;
      granted += 1;
    }
    if (granted) {
      packs += granted;
      users.add(token);
    }
  }
  return { day, packs, users: users.size };
}

export function emptyTodayPulse(now = Date.now()) {
  return { day: jerusalemDayKey(now), packs: 0, users: 0 };
}

/** Jerusalem calendar days ending at `now`, oldest → newest. */
export function jerusalemDayRange(days = 14, now = Date.now()) {
  const count = Math.min(90, Math.max(1, Math.round(Number(days) || 14)));
  const end = jerusalemDayKey(now);
  const noon = Date.parse(`${end}T12:00:00+03:00`);
  const anchor = Number.isFinite(noon) ? noon : now;
  const range = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    range.push(jerusalemDayKey(anchor - offset * 24 * 60 * 60 * 1000));
  }
  return range;
}

export const DAILY_ACTIVE_DEFINITION = "Unique sessions that opened ≥1 card that Jerusalem day (seen_at)";

/** Idle grants are stamped with their scheduled slot, not the visit, so activity reads seen_at. */
export function countsAsDailyOpen(acquiredBy) {
  const source = String(acquiredBy || "");
  return !source.includes("debug") && !source.includes("simulated");
}

/** Daily active users for Studio: unique sessions with ≥1 card opened that Jerusalem day. */
export function countDailyPulseSeries(sessions, days = 14, now = Date.now()) {
  const range = jerusalemDayRange(days, now);
  const byDay = new Map(range.map((day) => [day, { day, packs: 0, users: new Set() }]));
  for (const [token, session] of Object.entries(sessions || {})) {
    for (const instance of session?.instances || []) {
      if (!instance?.seenAt || !countsAsDailyOpen(instance.acquiredBy)) continue;
      const seen = Date.parse(instance.seenAt);
      if (!Number.isFinite(seen)) continue;
      const bucket = byDay.get(jerusalemDayKey(seen));
      if (!bucket) continue;
      bucket.packs += 1;
      bucket.users.add(token);
    }
  }
  return range.map((day) => {
    const { packs, users } = byDay.get(day);
    return { day, packs, users: users.size };
  });
}
