import assert from "node:assert/strict";
import test from "node:test";
import {
  ackStreakCalendar,
  applyVisitStreak,
  noteSkippedStreakPrize,
  calendarDay,
  datePrizeFor,
  publicDateReward,
  publicStreakCalendar,
  streakAcquiredBy,
  BONUS_DAYS,
  DATE_PRIZES,
  ELECTION_DAY,
  ELECTION_GRID_DATES,
  ELECTION_GRID_END,
  ELECTION_GRID_START,
  STREAK_STAR_TIERS,
  streakRewardForDay,
  visitStreakExtras,
} from "../server/streak-calendar.js";

const monday = Date.parse("2026-09-21T10:00:00+03:00");
const DAY = 24 * 60 * 60 * 1000;

test("visit streak counts Jerusalem days and resets after a gap", () => {
  const session = {};
  assert.equal(applyVisitStreak(session, monday).stamped, true);
  assert.equal(session.visitDay, "2026-09-21");
  assert.equal(session.visitStreak, 1);
  assert.deepEqual(session.visitDates, ["2026-09-21"]);
  assert.equal(applyVisitStreak(session, monday + 60 * 60 * 1000).stamped, false);
  assert.equal(session.visitStreak, 1);
  assert.deepEqual(session.visitDates, ["2026-09-21"]);
  assert.equal(applyVisitStreak(session, monday + DAY).stamped, true);
  assert.equal(session.visitStreak, 2);
  assert.equal(applyVisitStreak(session, monday + 3 * DAY).stamped, true);
  assert.equal(session.visitStreak, 1);
  assert.equal(session.bestVisitStreak, 2);
  assert.equal(session.visitStreakClaims.length, 0);
  assert.deepEqual(session.visitDates, ["2026-09-21", "2026-09-22", "2026-09-24"]);
});

test("a long run keeps streak claims and does not open a second month", () => {
  const session = {};
  let last;
  for (let index = 0; index < 30; index += 1) {
    last = applyVisitStreak(session, monday + index * DAY);
  }
  assert.equal(session.visitStreak, 30);
  assert.equal(calendarDay(session.visitStreak), 30);
  assert.equal(last.reward.stars, 3);
  assert.equal(session.pendingStreakReward, null);
  session.visitStreakClaims = [30];
  applyVisitStreak(session, monday + 30 * DAY);
  assert.equal(session.visitStreak, 31);
  assert.equal(calendarDay(session.visitStreak), 31);
  assert.deepEqual(session.visitStreakClaims, [30]);
  assert.equal(session.pendingStreakReward, null);
  assert.equal(session.visitDates.length, 31);
  assert.equal(streakAcquiredBy(33, 6), "streak-6");
  assert.equal(streakAcquiredBy(10, 11), null);

  const calendar = publicStreakCalendar(session);
  assert.equal(calendar.day, 31);
  assert.equal(calendar.days.length, 35);
  assert.equal(calendar.days[0].date, ELECTION_GRID_START);
  assert.equal(calendar.days[0].date, "2026-09-27");
  assert.equal(calendar.days.at(-1).date, ELECTION_GRID_END);
  assert.equal(calendar.days.some((cell) => cell.date.startsWith("2026-11")), false);
  assert.equal(calendar.closed, false);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-09-27").checked, true);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-09-26"), undefined);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-10-21").checked, true);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-10-22").checked, false);
});

test("reward days stay on the ladder without a warehouse hold", () => {
  assert.equal(Object.keys(DATE_PRIZES).length, 32);
  assert.deepEqual(Object.keys(BONUS_DAYS).sort(), ["2026-10-11", "2026-10-18", "2026-10-27", "2026-12-05", "2026-12-12", "2026-12-25", "2027-01-01"]);
  assert.deepEqual(publicDateReward(DATE_PRIZES["2026-12-25"]), { kind: "pack", label: "סט חדש", sublabel: "סוף השנה", setId: "set-12" });
  assert.deepEqual(publicDateReward(DATE_PRIZES["2026-12-12"]), { kind: "pack", label: "סט חדש", sublabel: "השבעה", setId: "set-11" });
  assert.deepEqual(publicDateReward(DATE_PRIZES["2026-12-05"]), { kind: "pack", label: "סט חדש", sublabel: "דצמבר", setId: "set-10" });
  assert.deepEqual(DATE_PRIZES["2026-10-11"], { kind: "pack", label: "סט חדש", sublabel: "העצמה נשית", setId: "set-7" });
  assert.deepEqual(DATE_PRIZES["2026-10-18"], { kind: "pack", label: "סט חדש", sublabel: "צדיקים", setId: "set-8" });
  assert.equal(DATE_PRIZES["2026-10-01"].stars, 1);
  assert.equal(DATE_PRIZES["2026-10-02"].kind, "pack");
  assert.equal(DATE_PRIZES["2026-10-03"], undefined);
  assert.equal(DATE_PRIZES["2026-09-30"], undefined);
  assert.equal(DATE_PRIZES[ELECTION_DAY].kind, "pack");
  assert.equal(DATE_PRIZES[ELECTION_DAY].label, "יום");
  assert.equal(DATE_PRIZES[ELECTION_DAY].sublabel, "הבחירות");
  assert.equal(DATE_PRIZES[ELECTION_DAY].cardId, "PROMO-ELECTION-0629-01");
  assert.deepEqual(DATE_PRIZES[ELECTION_DAY].stamp, { index: 7, of: 10 });
  assert.equal(DATE_PRIZES["2026-10-31"].stars, 3);
  assert.equal(ELECTION_GRID_DATES.length, 35);
  assert.equal(ELECTION_GRID_DATES[0], "2026-09-27");
  assert.equal(ELECTION_GRID_DATES.at(-1), "2026-10-31");
  assert.equal(ELECTION_GRID_DATES.includes(ELECTION_DAY), true);
  assert.equal(streakRewardForDay(1), null);
  assert.equal(streakRewardForDay(2).stars, 1);
  assert.equal(streakRewardForDay(4).stars, 1);
  assert.equal(streakRewardForDay(6).kind, "pack");
  assert.equal(streakRewardForDay(8).stars, 1);
  assert.equal(streakRewardForDay(14).stars, 2);
  assert.equal(streakRewardForDay(22).kind, "pack");
  assert.equal(streakRewardForDay(24).stars, 3);
  assert.equal(streakRewardForDay(26).kind, "pack");
  assert.equal(streakRewardForDay(28).kind, "pack");
  assert.equal(streakRewardForDay(30).stars, 3);
  assert.equal(streakRewardForDay(7), null);
  assert.equal(STREAK_STAR_TIERS[1], "Common");
  const session = {};
  let sixth;
  for (let index = 0; index < 6; index += 1) {
    sixth = applyVisitStreak(session, monday + index * DAY);
  }
  assert.equal(sixth.day, 6);
  assert.equal(sixth.reward.kind, "pack");
  assert.equal(session.pendingStreakReward, null);
  session.visitStreakClaims = [6];
  session.instances = [{ acquiredBy: "streak-6", cardId: "x", seenAt: null }];
  const calendar = publicStreakCalendar(session);
  assert.equal(calendar.day, 6);
  assert.equal(calendar.streak, 6);
  assert.equal(calendar.showPopup, true);
  assert.equal(calendar.pendingReward, undefined);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-10-01").reward.stars, 1);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-09-27").reward, null);
  assert.equal(calendar.days.filter((cell) => cell.checked).length, 0);
  assert.equal(calendar.ladder[0].held, undefined);
  assert.equal(calendar.ladder[0].runDay, 6);
  assert.equal(calendar.ladder[0].claimed, true);
  assert.equal(calendar.ladder[0].opened, false);
  assert.equal(calendar.ladder[0].reward.kind, "pack");
  assert.equal(calendar.ladder[1].runDay, 8);
  assert.equal(calendar.ladder[1].reward.stars, 1);
  session.instances[0].seenAt = "2026-09-25T07:00:00.000Z";
  assert.equal(publicStreakCalendar(session).ladder[0].opened, true);
  assert.equal(ackStreakCalendar(session), true);
  assert.equal(publicStreakCalendar(session).showPopup, false);
  assert.deepEqual(visitStreakExtras(session).visitDay, "2026-09-26");
  assert.equal(visitStreakExtras(session).visitDates.includes("2026-09-21"), true);
});

test("1 January 2027 opens the שנה חדשה set, with no season mark on the December or January grids", () => {
  for (const visitDay of ["2026-12-31", "2027-01-01"]) {
    const calendar = publicStreakCalendar({ visitStreak: 1, visitDay, visitDates: [visitDay] });
    assert.equal(calendar.days.some((cell) => cell.seasonStart), false);
    const cell = calendar.days.find(({ date }) => date === "2027-01-01");
    assert.deepEqual(cell.reward, { kind: "pack", label: "סט חדש", sublabel: "שנה חדשה", setId: "set-13" });
  }
  const january = publicStreakCalendar({ visitStreak: 1, visitDay: "2027-01-01", visitDates: ["2027-01-01"] });
  assert.equal(january.days.filter(({ date }) => date.startsWith("2027-01-")).length, 31);
});

test("a mid-grid start checks only stored visit dates", () => {
  const session = {
    visitStreak: 3,
    visitDay: "2026-10-18",
    visitDates: ["2026-10-18"],
  };
  const calendar = publicStreakCalendar(session);
  assert.deepEqual(
    calendar.days.filter((cell) => cell.checked).map((cell) => cell.date),
    // 2026-10-18 is the bonus day: its V waits until the gift is taken.
    [],
  );
  assert.equal(calendar.days.find((cell) => cell.date === "2026-10-18").checked, false);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-10-04").checked, false);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-10-16").checked, false);
  assert.equal(calendar.days.find((cell) => cell.election).date, ELECTION_DAY);
  assert.equal(calendar.days.find((cell) => cell.election).reward.kind, "pack");
  assert.equal(calendar.days.find((cell) => cell.election).reward.label, "יום");
  assert.equal(calendar.days.find((cell) => cell.election).reward.sublabel, "הבחירות");
  assert.equal(calendar.days.find((cell) => cell.election).reward.cardId, "PROMO-ELECTION-0629-01");
  assert.equal(calendar.days.find((cell) => cell.election).reward.stamp, undefined);
  assert.equal(calendar.ladder[0].runDay, 3);
  assert.equal(calendar.ladder[0].reward, null);
  assert.equal(calendar.ladder[1].runDay, 4);
  assert.equal(calendar.ladder[1].reward.stars, 1);
  assert.equal(calendar.ladder[2].runDay, 6);
  assert.equal(calendar.ladder[2].reward.kind, "pack");
  assert.equal(calendar.ladder.some((rung) => rung.runDay === 7), false);
  assert.equal(calendar.nextDatePrize.date, "2026-10-18");
  assert.equal(calendar.nextDatePrize.wait, 0);
  assert.equal(calendar.nextDatePrize.reward.setId, "set-8");
});

test("an old run length does not invent visit dates", () => {
  const session = { visitStreak: 3, visitDay: "2026-10-15" };
  const calendar = publicStreakCalendar(session);
  assert.deepEqual(session.visitDates, ["2026-10-15"]);
  assert.deepEqual(
    calendar.days.filter((cell) => cell.checked).map((cell) => cell.date),
    ["2026-10-15"],
  );
});

test("1 November rolls forward to the November grid, keeps the run ladder, and never closes", () => {
  const session = {
    visitStreak: 40,
    visitDay: "2026-11-01",
    visitDates: ["2026-10-20", "2026-10-27", "2026-11-01"],
    visitStreakClaims: [],
    instances: [],
  };
  const calendar = publicStreakCalendar(session);
  assert.equal(calendar.closed, false);
  assert.equal(calendar.streak, 40);
  assert.equal(calendar.day, 40);
  assert.equal(calendar.days.length, 35);
  assert.equal(calendar.days[0].date, "2026-11-01");
  assert.equal(calendar.days.at(-1).date, "2026-12-05");
  assert.equal(calendar.days.find((cell) => cell.date === "2026-11-01").current, true);
  assert.equal(calendar.days.find((cell) => cell.date === "2026-11-01").monthChip, "נוב׳");
  assert.equal(calendar.days.find((cell) => cell.date === "2026-12-01").monthChip, "דצמ׳");
  assert.deepEqual(
    calendar.days.filter((cell) => cell.checked).map((cell) => cell.date),
    ["2026-11-01"],
  );
  assert.equal(calendar.ladder[0].runDay, 40);
  assert.equal(calendar.ladder[0].reward.kind, "pack");
  assert.equal(calendar.ladder[1].runDay, 42);
  assert.equal(calendar.ladder[1].reward.stars, 3);
  assert.equal(calendar.ladder[2].runDay, 44);
  assert.equal(calendar.ladder[2].reward.kind, "pack");
  assert.equal(calendar.nextDatePrize.date, "2026-11-01");
  assert.equal(calendar.nextDatePrize.waiting, true);
  assert.equal(calendar.nextDatePrize.reward.stars, 1);
});

test("December 2026 has its own date prizes; January 2027 spreads the monthly gifts out; February goes back to the monthly pattern", () => {
  const byKind = { 1: [], 2: [], 3: [], pack: [], none: [] };
  for (let day = 1; day <= 31; day += 1) {
    const reward = datePrizeFor(`2026-12-${String(day).padStart(2, "0")}`);
    byKind[reward ? (reward.kind === "pack" ? "pack" : reward.stars) : "none"].push(day);
  }
  assert.deepEqual(byKind[1], [1, 3, 9, 14, 19]);
  assert.deepEqual(byKind[2], [7, 11, 15, 20]);
  assert.deepEqual(byKind[3], [17, 22, 28, 31]);
  assert.deepEqual(byKind.pack, [2, 4, 5, 8, 12, 18, 24, 25, 26, 30], "the 5th, 12th and 25th are the December, השבעה and סוף השנה new-set packs");
  assert.deepEqual(byKind.none, [6, 10, 13, 16, 21, 23, 27, 29]);
  const tokens = (month) => Array.from({ length: 30 }, (_, index) => {
    const reward = datePrizeFor(`${month}-${String(index + 2).padStart(2, "0")}`);
    return reward ? String(reward.stars || "p") : "n";
  });
  const january = tokens("2027-01");
  assert.deepEqual([...january].sort(), tokens("2027-03").sort(), "January 2-31 gives exactly what the monthly pattern gives");
  assert.equal(january.some((token, index) => token === january[index + 1]), false, "no two days in a row are the same");
  assert.equal(datePrizeFor("2027-01-01").setId, "set-13", "January 1 is the new-set pack");
  assert.equal(datePrizeFor("2027-02-03"), null, "the 3rd is a no-gift day in the monthly pattern");
  assert.equal(datePrizeFor("2027-02-04").kind, "pack");
});

test("future months (Dec 2026, Feb 2028 leap, 2027, 2030) roll forever without repeating 2026 one-off bonus days", () => {
  const dec = publicStreakCalendar({ visitStreak: 5, visitDay: "2026-12-31", visitDates: ["2026-12-31"] });
  assert.equal(dec.closed, false);
  assert.equal(dec.days[0].date, "2026-11-29");
  assert.equal(dec.days.at(-1).date, "2027-01-02");
  assert.equal(dec.days.find((cell) => cell.date === "2026-12-01").monthChip, "דצמ׳");
  assert.equal(dec.days.find((cell) => cell.date === "2027-01-01").monthChip, "ינו׳");
  assert.equal(dec.days.find((cell) => cell.date === "2026-12-31").current, true);
  assert.equal(dec.nextDatePrize.date, "2026-12-31");
  assert.equal(dec.nextDatePrize.reward.stars, 3);

  const oct2027 = publicStreakCalendar({ visitStreak: 12, visitDay: "2027-10-27", visitDates: ["2027-10-27"] });
  assert.equal(oct2027.closed, false);
  for (const day of ["2027-10-11", "2027-10-18", "2027-10-27"]) {
    const cell = oct2027.days.find((item) => item.date === day);
    assert.ok(cell, `missing ${day}`);
    assert.equal(cell.election, false);
    assert.equal(cell.reward?.cardId, undefined);
    assert.equal(cell.reward?.setId, undefined);
  }
  assert.equal(oct2027.days.find((item) => item.date === "2027-10-27").reward.stars, 3);

  const feb2028 = publicStreakCalendar({ visitStreak: 2, visitDay: "2028-02-29", visitDates: ["2028-02-29"] });
  assert.equal(feb2028.closed, false);
  assert.equal(feb2028.days[0].date, "2028-01-30");
  assert.equal(feb2028.days.at(-1).date, "2028-03-04");
  const leapDay = feb2028.days.find((item) => item.date === "2028-02-29");
  assert.equal(leapDay.current, true);
  assert.equal(leapDay.reward.stars, 3);

  const y2030 = publicStreakCalendar({ visitStreak: 20, visitDay: "2030-07-04", visitDates: ["2030-07-04"] });
  assert.equal(y2030.closed, false);
  assert.equal(y2030.days.find((item) => item.date === "2030-07-01").monthChip, "יולי");
  assert.equal(y2030.days.find((item) => item.date === "2030-07-04").current, true);
  assert.equal(y2030.days.find((item) => item.date === "2030-07-04").reward.kind, "pack");
});

test("closing the table on an unopened prize marks the skip; opening it does not", () => {
  const session = {
    visitDay: "2026-09-22",
    visitStreak: 2,
    visitStreakClaims: [2],
    instances: [{ acquiredBy: "streak-2", seenAt: null }],
  };
  assert.equal(noteSkippedStreakPrize(session), true);
  assert.equal(session.streakPrizeSkipped, true);
  assert.equal(noteSkippedStreakPrize(session), false);
  assert.equal(visitStreakExtras(session).streakPrizeSkipped, true);

  const opened = {
    visitDay: "2026-09-22",
    visitStreak: 2,
    visitStreakClaims: [2],
    instances: [{ acquiredBy: "streak-2", seenAt: "2026-09-22T08:00:00.000Z" }],
  };
  assert.equal(noteSkippedStreakPrize(opened), false);
  assert.equal(opened.streakPrizeSkipped, undefined);

  const quiet = { visitDay: "2026-09-21", visitStreak: 1, visitStreakClaims: [], instances: [] };
  assert.equal(noteSkippedStreakPrize(quiet), false);
});

test("calendar popup is suppressed on day 1 and auto-opens from day 2", () => {
  const monday = Date.parse("2026-09-21T07:00:00.000Z");
  const session = {};
  applyVisitStreak(session, monday);
  assert.equal(publicStreakCalendar(session).streak, 1);
  assert.equal(publicStreakCalendar(session).showPopup, false);
  applyVisitStreak(session, monday + 24 * 60 * 60 * 1000);
  assert.equal(publicStreakCalendar(session).streak, 2);
  assert.equal(publicStreakCalendar(session).showPopup, true);
  assert.equal(ackStreakCalendar(session), true);
  assert.equal(publicStreakCalendar(session).showPopup, false);
});

test("bonus day re-shows the popup once even after an ordinary ack, and never on day 1", () => {
  const base = { visitDay: "2026-10-11", visitDates: ["2026-10-10", "2026-10-11"], visitStreak: 2 };
  assert.equal(publicStreakCalendar({ ...base, streakCalendarAckDay: "2026-10-11" }).showPopup, true);
  const session = { ...base, streakCalendarAckDay: "2026-10-11" };
  assert.equal(ackStreakCalendar(session), true);
  assert.equal(ackStreakCalendar(session), false);
  assert.equal(publicStreakCalendar(session).showPopup, false);
  assert.equal(publicStreakCalendar({ ...base, visitStreak: 1 }).showPopup, false);
  const nextDay = { visitDay: "2026-10-12", visitDates: ["2026-10-11", "2026-10-12"], visitStreak: 3, streakCalendarAckDay: "2026-10-11+bonus" };
  assert.equal(publicStreakCalendar(nextDay).showPopup, true);
  ackStreakCalendar(nextDay);
  assert.equal(nextDay.streakCalendarAckDay, "2026-10-12");
});

test("December's new-set day 2026-12-05 is still open to players who already took that date's own prize", () => {
  // Before the bonus was added, the 5th's own prize (one 1-star card) was granted and claimed as "2026-12-05".
  const session = {
    visitStreak: 4,
    visitDay: "2026-12-05",
    visitDates: ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"],
    visitDateClaims: ["2026-12-05"],
    instances: [{ instanceId: "old", cardId: "SET9-01", acquiredBy: "date-2026-12-05", seenAt: "2026-12-05T06:00:00.000Z" }],
  };
  const calendar = publicStreakCalendar(session);
  const cell = calendar.days.find((day) => day.date === "2026-12-05");
  assert.deepEqual(cell.reward, { kind: "pack", label: "סט חדש", sublabel: "דצמבר", setId: "set-10" });
  assert.equal(cell.claimed, false);
  assert.equal(cell.opened, false);
  assert.equal(cell.checked, false, "the V waits until the December pack is taken");
  assert.equal(calendar.showPopup, true, "the popup shows once more for the bonus");
});

test("השבעה's new-set day 2026-12-12 is still open to players who already took that date's own prize", () => {
  // Before the bonus was added, the 5th's own prize (one 1-star card) was granted and claimed as "2026-12-12".
  const session = {
    visitStreak: 4,
    visitDay: "2026-12-12",
    visitDates: ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"],
    visitDateClaims: ["2026-12-12"],
    instances: [{ instanceId: "old", cardId: "SET9-01", acquiredBy: "date-2026-12-12", seenAt: "2026-12-12T06:00:00.000Z" }],
  };
  const calendar = publicStreakCalendar(session);
  const cell = calendar.days.find((day) => day.date === "2026-12-12");
  assert.deepEqual(cell.reward, { kind: "pack", label: "סט חדש", sublabel: "השבעה", setId: "set-11" });
  assert.equal(cell.claimed, false);
  assert.equal(cell.opened, false);
  assert.equal(cell.checked, false, "the V waits until the השבעה pack is taken");
  assert.equal(calendar.showPopup, true, "the popup shows once more for the bonus");
});

test("סוף השנה's new-set day 2026-12-25 is still open to players who already took that date's own prize", () => {
  // Before the bonus was added, the 25th's own prize (one 2-star card) was granted and claimed as "2026-12-25".
  const session = {
    visitStreak: 4,
    visitDay: "2026-12-25",
    visitDates: ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"],
    visitDateClaims: ["2026-12-25"],
    instances: [{ instanceId: "old", cardId: "SET9-01", acquiredBy: "date-2026-12-25", seenAt: "2026-12-25T06:00:00.000Z" }],
  };
  const calendar = publicStreakCalendar(session);
  const cell = calendar.days.find((day) => day.date === "2026-12-25");
  assert.deepEqual(cell.reward, { kind: "pack", label: "סט חדש", sublabel: "סוף השנה", setId: "set-12" });
  assert.equal(cell.claimed, false);
  assert.equal(cell.opened, false);
  assert.equal(cell.checked, false, "the V waits until the סוף השנה pack is taken");
  assert.equal(calendar.showPopup, true, "the popup shows once more for the bonus");
});
