import { jerusalemDay, previousJerusalemDay } from "./numbered.js";

/** Sunday of the week that contains 30 September 2026, through election month. */
export const ELECTION_GRID_START = "2026-09-27";
export const ELECTION_GRID_END = "2026-10-31";
export const ELECTION_DAY = "2026-10-27";

const RARITY = (stars) => Object.freeze({ kind: "rarity", stars });
const PACK = Object.freeze({ kind: "pack" });

/** Even run days: 11 prizes, then 3-star, pack, pack forever. Odd days have no streak prize. */
const STREAK_REWARD_PREFIX = Object.freeze([
  RARITY(1), RARITY(1), PACK, RARITY(1), PACK, PACK, RARITY(2), PACK, PACK, RARITY(2), PACK,
]);
const STREAK_REWARD_TAIL = Object.freeze([RARITY(3), PACK, PACK]);

/**
 * Showing up on that Jerusalem date. 1/2/3 are one card of that star tier, p is one pack, n is no gift.
 * October 2026, from the 1st.
 */
const OCTOBER_DATE_PATTERN = "1,p,n,p,1,p,n,p,2,p,n,2,p,2,n,p,3,n,p,3,p,p,2,2,3,3,3,p,3,p,3";
const MONTHLY_DATE_TOKENS = Object.freeze(OCTOBER_DATE_PATTERN.split(",").map(prizeFromToken));

/** Months with their own pattern (same tokens, from the 1st). Every other month uses the October pattern. */
const MONTH_DATE_PATTERNS = Object.freeze({
  "2026-12": "1,p,1,p,1,n,2,p,1,n,2,p,n,1,2,n,3,p,1,2,n,3,n,p,2,p,n,3,n,p,3",
  // The same gifts as the monthly pattern, spread over the month. The 1st holds only the new-set pack (BONUS_DAYS).
  "2027-01": "n,1,p,3,n,p,2,p,n,p,3,2,p,n,p,3,2,p,3,n,p,2,p,3,p,2,p,n,3,p,3",
});
const MONTH_DATE_TOKENS = Object.freeze(Object.fromEntries(
  Object.entries(MONTH_DATE_PATTERNS).map(([month, pattern]) => [month, Object.freeze(pattern.split(",").map(prizeFromToken))]),
));

function prizeFromToken(token) {
  if (token === "p") return PACK;
  const stars = Number(token);
  if (stars === 1 || stars === 2 || stars === 3) return RARITY(stars);
  return null;
}

/**
 * One-day bonus prizes keyed by Jerusalem date. They replace that date's pattern token,
 * pull only from `setId` (that set's own star odds), and re-show the popup once that day.
 */
export const BONUS_DAYS = Object.freeze({
  "2026-10-11": Object.freeze({ kind: "pack", label: "סט חדש", sublabel: "העצמה נשית", setId: "set-7" }),
  "2026-10-18": Object.freeze({ kind: "pack", label: "סט חדש", sublabel: "צדיקים", setId: "set-8" }),
  // Added on the day itself, after players had already taken that date's own prize: `ownClaim`
  // gives the bonus its own claim key, so they still get the pack.
  "2026-12-05": Object.freeze({ kind: "pack", label: "סט חדש", sublabel: "דצמבר", setId: "set-10", ownClaim: true }),
  "2026-12-12": Object.freeze({ kind: "pack", label: "סט חדש", sublabel: "השבעה", setId: "set-11", ownClaim: true }),
  "2026-12-25": Object.freeze({ kind: "pack", label: "סט חדש", sublabel: "סוף השנה", setId: "set-12", ownClaim: true }),
  "2027-01-01": Object.freeze({ kind: "pack", label: "סט חדש", sublabel: "שנה חדשה", setId: "set-13", ownClaim: true }),
  "2026-10-27": Object.freeze({
    kind: "pack",
    label: "יום",
    sublabel: "הבחירות",
    cardId: "PROMO-ELECTION-0629-01",
    stamp: Object.freeze({ index: 7, of: 10 }),
  }),
});

/** Calendar payloads keep kind, label, and cardId. The stamp and claim flag stay on the server. */
export function publicDateReward(reward) {
  if (!reward || typeof reward !== "object" || !(Object.hasOwn(reward, "stamp") || Object.hasOwn(reward, "ownClaim"))) return reward || null;
  const { stamp, ownClaim, ...rest } = reward;
  return rest;
}

/** The visitDateClaims entry for a date: the date itself, or `<date>+bonus` for an ownClaim bonus day. */
export function dateClaimKey(date) {
  return BONUS_DAYS[date]?.ownClaim ? bonusAckMarker(date) : date;
}

export function bonusDayFor(date) {
  return BONUS_DAYS[date] || null;
}

/** The ack marker for a bonus day, so an ordinary ack from earlier that day still shows the popup once more. */
export function bonusAckMarker(date) {
  return `${date}+bonus`;
}

function buildDatePrizes() {
  const prizes = {};
  OCTOBER_DATE_PATTERN.split(",").forEach((token, index) => {
    const reward = prizeFromToken(token);
    if (!reward) return;
    prizes[`2026-10-${String(index + 1).padStart(2, "0")}`] = reward;
  });
  for (const [date, reward] of Object.entries(BONUS_DAYS)) prizes[date] = reward;
  return Object.freeze(prizes);
}

export const DATE_PRIZES = buildDatePrizes();

export const STREAK_STAR_TIERS = Object.freeze({
  1: "Common",
  2: "Uncommon",
  3: "Rare",
});

const DAY_MS = 24 * 60 * 60 * 1000;

function shiftJerusalemDay(iso, days) {
  const noon = Date.parse(`${iso}T12:00:00+03:00`);
  return jerusalemDay(noon + days * DAY_MS);
}

function buildElectionGridDates() {
  const dates = [];
  for (let offset = 0; offset < 40; offset += 1) {
    const date = shiftJerusalemDay(ELECTION_GRID_START, offset);
    dates.push(date);
    if (date === ELECTION_GRID_END) break;
  }
  return Object.freeze(dates);
}

export const ELECTION_GRID_DATES = buildElectionGridDates();

function buildMonthGridDates(yearMonth) {
  const [year, month] = String(yearMonth || "").split("-").map(Number);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return ELECTION_GRID_DATES;
  }
  const firstOfMonth = `${yearMonth}-01`;
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastDow = new Date(Date.UTC(year, month - 1, lastDayOfMonth)).getUTCDay();
  const lastOfMonth = `${yearMonth}-${String(lastDayOfMonth).padStart(2, "0")}`;
  const gridStart = shiftJerusalemDay(firstOfMonth, -firstDow);
  const gridEnd = shiftJerusalemDay(lastOfMonth, 6 - lastDow);
  const dates = [];
  for (let offset = 0; offset < 49; offset += 1) {
    const date = shiftJerusalemDay(gridStart, offset);
    dates.push(date);
    if (date === gridEnd) break;
  }
  return dates;
}

export function calendarGridDates(today) {
  if (!today || today <= ELECTION_GRID_END) return ELECTION_GRID_DATES;
  return buildMonthGridDates(today.slice(0, 7));
}

/** The run day itself. Streak prizes do not wrap onto a 30-day table. */
export function calendarDay(streak) {
  return Math.max(0, Math.round(Number(streak) || 0));
}

/** The prize earned when the run reached `cellDay`. Run day 6 is `streak-6`. */
export function streakAcquiredBy(visitStreak, cellDay) {
  const streak = Math.max(0, Math.round(Number(visitStreak) || 0));
  const day = Math.round(Number(cellDay) || 0);
  if (!streak || day < 1 || day > streak) return null;
  return `streak-${day}`;
}

/** First Jerusalem day of the current run (visitDay minus run length - 1). */
export function runStartDay(session) {
  const streak = Math.max(0, Math.round(Number(session?.visitStreak) || 0));
  if (!session?.visitDay || streak < 1) return null;
  return shiftJerusalemDay(session.visitDay, -(streak - 1));
}

/**
 * The streak prize granted in THIS run for `cellDay`. acquiredBy is only "streak-N", so a run after a
 * reset would otherwise match the prize of an earlier run's same day. Prefer an unopened one.
 */
export function currentRunStreakInstance(session, cellDay) {
  const acquiredBy = `streak-${Math.round(Number(cellDay) || 0)}`;
  const start = runStartDay(session);
  const matches = (session?.instances || []).filter((item) => {
    if (item?.acquiredBy !== acquiredBy) return false;
    if (!start) return true;
    const pulled = Date.parse(item.pulledAt || item.seenAt || "");
    return !Number.isFinite(pulled) || jerusalemDay(pulled) >= start;
  });
  return matches.find((item) => !item.seenAt) || matches[0] || null;
}

/** Every card of that prize: a prize pack's three cards share acquiredBy and pulledAt. */
export function currentRunStreakCards(session, cellDay) {
  const first = currentRunStreakInstance(session, cellDay);
  if (!first) return [];
  return session.instances.filter((item) => item?.acquiredBy === first.acquiredBy && String(item.pulledAt) === String(first.pulledAt));
}

export function datePrizeFor(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return null;
  if (BONUS_DAYS[date]) return BONUS_DAYS[date];
  if (date < "2026-10-01") return null;
  const day = Number(date.slice(8, 10));
  return (MONTH_DATE_TOKENS[date.slice(0, 7)] || MONTHLY_DATE_TOKENS)[day - 1] || null;
}

export function dateAcquiredBy(date) {
  return datePrizeFor(date) ? `date-${dateClaimKey(date)}` : null;
}

export function streakRewardForDay(day) {
  const count = Math.round(Number(day) || 0);
  if (count < 2 || count % 2 !== 0) return null;
  const index = count / 2 - 1;
  if (index < STREAK_REWARD_PREFIX.length) return STREAK_REWARD_PREFIX[index];
  const tail = index - STREAK_REWARD_PREFIX.length;
  return STREAK_REWARD_TAIL[tail % STREAK_REWARD_TAIL.length];
}

function validVisitDates(value) {
  const dates = new Set();
  for (const item of Array.isArray(value) ? value : []) {
    const day = String(item || "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) dates.add(day);
  }
  return [...dates].sort();
}

function rememberVisit(session, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ""))) return;
  if (session.visitDates.includes(day)) return;
  session.visitDates = [...session.visitDates, day].sort();
}

export function visitStreakExtras(session) {
  return {
    visitDay: session.visitDay || null,
    visitDates: validVisitDates(session.visitDates),
    visitStreak: session.visitStreak || 0,
    bestVisitStreak: Math.max(Number(session.bestVisitStreak) || 0, session.visitStreak || 0),
    visitStreakClaims: Array.isArray(session.visitStreakClaims) ? session.visitStreakClaims : [],
    visitDateClaims: Array.isArray(session.visitDateClaims) ? session.visitDateClaims : [],
    pendingStreakReward: session.pendingStreakReward || null,
    streakCalendarAckDay: session.streakCalendarAckDay || null,
    streakPrizeSkipped: Boolean(session.streakPrizeSkipped),
  };
}

export function normalizeVisitStreak(session) {
  if (!session || typeof session !== "object") return session;
  session.visitDay ??= null;
  session.visitStreak ??= 0;
  session.bestVisitStreak ??= session.visitStreak;
  session.visitStreakClaims ??= [];
  session.visitDateClaims ??= [];
  session.pendingStreakReward ??= null;
  session.streakCalendarAckDay ??= null;
  session.streakPrizeSkipped = Boolean(session.streakPrizeSkipped);
  session.visitDates = validVisitDates(session.visitDates);
  if (session.visitDay && !session.visitDates.includes(session.visitDay)) {
    session.visitDates = [...session.visitDates, session.visitDay].sort();
  }
  return session;
}

/**
 * visitStreak is the run. The home flame reads it. A missed Jerusalem day resets it to 1.
 * visitDates is the set of Jerusalem dates actually stamped. It is not rebuilt from the run length.
 * A missed day resets the run. It does not erase visit dates or date-prize claims.
 * Streak prizes continue on every even run day. They do not restart after day 30.
 */
export function applyVisitStreak(session, nowMs) {
  normalizeVisitStreak(session);
  const today = jerusalemDay(nowMs);
  const dayNow = calendarDay(session.visitStreak);
  if (session.visitDay === today) {
    rememberVisit(session, today);
    return { stamped: false, day: dayNow, reward: streakRewardForDay(dayNow), reset: false };
  }
  const consecutive = session.visitDay === previousJerusalemDay(nowMs);
  const next = consecutive ? Math.max(0, Number(session.visitStreak) || 0) + 1 : 1;
  const reset = !consecutive;
  if (reset) {
    session.visitStreakClaims = [];
    session.pendingStreakReward = null;
  }
  session.visitStreak = next;
  session.visitDay = today;
  rememberVisit(session, today);
  session.bestVisitStreak = Math.max(Number(session.bestVisitStreak) || 0, next);
  const day = calendarDay(next);
  const reward = streakRewardForDay(day);
  return { stamped: true, day, reward, reset };
}

function calendarAckFor(day) {
  return bonusDayFor(day) ? bonusAckMarker(day) : day;
}

export function ackStreakCalendar(session) {
  if (!session?.visitDay) return false;
  const marker = calendarAckFor(session.visitDay);
  if (session.streakCalendarAckDay === marker) return false;
  session.streakCalendarAckDay = marker;
  return true;
}

/** Closing the table while today's prize is still unopened. Opening the prize does not set this. */
export function noteSkippedStreakPrize(session) {
  if (!session || session.streakPrizeSkipped) return false;
  const day = calendarDay(session.visitStreak);
  if (!streakRewardForDay(day)) return false;
  if (!(session.visitStreakClaims || []).includes(day)) return false;
  const instance = currentRunStreakInstance(session, day);
  if (!instance || instance.seenAt) return false;
  session.streakPrizeSkipped = true;
  return true;
}

function nextPrizeRunDays(streak, count) {
  const found = [];
  const start = Math.max(0, Math.round(Number(streak) || 0));
  for (let ahead = 1; ahead <= 8 && found.length < count; ahead += 1) {
    const runDay = start + ahead;
    if (streakRewardForDay(calendarDay(runDay))) found.push(runDay);
  }
  return found;
}

function ladderRung(streak, runDay, { current = false, claims, session }) {
  const cycleDay = calendarDay(runDay);
  const reward = streakRewardForDay(cycleDay);
  const claimed = Boolean(current && reward && claims.has(cycleDay));
  const granted = claimed ? currentRunStreakInstance(session, cycleDay) : null;
  return {
    runDay,
    cycleDay,
    wait: current ? 0 : Math.max(0, runDay - streak),
    current,
    reward: reward || null,
    claimed,
    opened: Boolean(granted?.seenAt),
  };
}

/** Current run day, then the next two streak prizes. The client paints this and does not own the table. */
export function publicStreakLadder(session) {
  const streak = Math.max(0, Number(session?.visitStreak) || 0);
  const bestStreak = Math.max(Number(session?.bestVisitStreak) || 0, streak);
  const claims = new Set(session?.visitStreakClaims || []);
  const current = ladderRung(streak, streak, { current: true, claims, session });
  const upcoming = nextPrizeRunDays(streak, 2).map((runDay) => (
    ladderRung(streak, runDay, { claims, session })
  ));
  return [current, ...upcoming];
}

function daysBetween(from, to) {
  const start = Date.parse(`${from}T12:00:00+03:00`);
  const end = Date.parse(`${to}T12:00:00+03:00`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / DAY_MS);
}

/** Next calendar gift, or today's gift while it is still unopened. The client does not own DATE_PRIZES. */
export function publicNextDatePrize(session) {
  const today = session?.visitDay || null;
  if (!today) return null;
  const claims = new Set(session?.visitDateClaims || []);
  const instances = session?.instances || [];
  const todayReward = datePrizeFor(today);
  if (todayReward) {
    const granted = instances.find((item) => item?.acquiredBy === dateAcquiredBy(today));
    if (!granted?.seenAt) {
      return {
        date: today,
        wait: 0,
        reward: publicDateReward(todayReward),
        waiting: true,
        claimed: claims.has(dateClaimKey(today)),
        opened: false,
      };
    }
  }
  let date = null;
  for (let offset = 1; offset <= 40; offset += 1) {
    const candidate = shiftJerusalemDay(today, offset);
    if (datePrizeFor(candidate)) {
      date = candidate;
      break;
    }
  }
  if (!date) return null;
  return {
    date,
    wait: daysBetween(today, date),
    reward: publicDateReward(datePrizeFor(date)),
    waiting: false,
    claimed: false,
    opened: false,
  };
}

const SHORT_MONTHS = Object.freeze({
  "01": "ינו׳",
  "02": "פבר׳",
  "03": "מרץ",
  "04": "אפר׳",
  "05": "מאי",
  "06": "יוני",
  "07": "יולי",
  "08": "אוג׳",
  "09": "ספט׳",
  "10": "אוק׳",
  "11": "נוב׳",
  "12": "דצמ׳",
});

function monthChip(date) {
  if (!String(date || "").endsWith("-01")) return "";
  return SHORT_MONTHS[String(date).slice(5, 7)] || "";
}

export function publicStreakCalendar(session, { electionPreview = false } = {}) {
  if (session && typeof session === "object") normalizeVisitStreak(session);
  const streak = Math.max(0, Number(session?.visitStreak) || 0);
  const bestStreak = Math.max(Number(session?.bestVisitStreak) || 0, streak);
  const today = session?.visitDay || null;
  const visited = new Set(session?.visitDates || []);
  const dateClaims = new Set(session?.visitDateClaims || []);
  const instances = session?.instances || [];
  return {
    streak,
    bestStreak,
    day: streak,
    cycleDay: calendarDay(streak),
    today,
    closed: false,
    // Day 1 is the tutorial day: no auto popup until the second visit day.
    showPopup: Boolean(today && streak >= 2 && session?.streakCalendarAckDay !== calendarAckFor(today)),
    days: calendarGridDates(today).map((date) => {
      const reward = datePrizeFor(date);
      const granted = reward ? instances.find((item) => item?.acquiredBy === dateAcquiredBy(date)) : null;
      return {
        date,
        day: Number(date.slice(-2)),
        monthChip: monthChip(date),
        // A bonus day's V waits until its gift is taken.
        checked: visited.has(date) && !(bonusDayFor(date) && !dateClaims.has(dateClaimKey(date)) && !granted?.seenAt),
        current: date === today,
        election: date === ELECTION_DAY,
        reward: publicDateReward(reward),
        claimed: Boolean(reward && dateClaims.has(dateClaimKey(date))),
        opened: Boolean(granted?.seenAt),
        // Localhost only: the election cell can be opened before 27 Oct. Production never sets this.
        previewOpen: Boolean(
          electionPreview
          && date === ELECTION_DAY
          && date !== today
          && reward
          && !dateClaims.has(dateClaimKey(date))
          && !granted?.seenAt
        ),
      };
    }),
    ladder: publicStreakLadder(session),
    nextDatePrize: publicNextDatePrize(session),
  };
}
