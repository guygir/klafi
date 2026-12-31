import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { currentSeasonId, isSetInRotation, isUpcomingSet, rotationSetIds, isFinishedSet, seasonOfSet, startedSeasons } from "../public/seasons.js";
import { cardPullOdds, DEFAULT_PACK_SETS, isPackSetOpen } from "../server/pack-config.js";
import { bestLevelEver, rollSessionSeason, seasonHighestRank } from "../server/session-season.js";
import { achievementMeasures, achievementState, expandAchievementCatalog, pendingAchievementStamps } from "../server/achievements.js";
import { createKalpiApp, progressionState } from "../server/app.js";
import { runtimePaths } from "../server/runtime.js";
import { slimPublicState } from "../server/slim-state.js";
import { collectorBoardsBySeason } from "../server/collector-board.js";

const { appRoot } = runtimePaths();
const readJson = async (rel) => JSON.parse(await readFile(path.join(appRoot, rel), "utf8"));
const SEASON_1 = Date.parse("2026-11-15T12:00:00+02:00");
const SEASON_2 = Date.parse("2026-12-02T12:00:00+02:00");

test("seasons: season 1 holds every set before November, season 2 opens on 1 December", () => {
  for (const id of ["party-leaders", "party-slot-2", "decisions", "records", "set-5", "set-6", "set-7", "set-8", "special-events"]) {
    assert.equal(seasonOfSet(id), 1, id);
  }
  assert.equal(seasonOfSet("set-9"), 2);
  assert.equal(currentSeasonId(SEASON_1), 1);
  assert.equal(currentSeasonId(Date.parse("2026-11-30T23:59:59+02:00")), 1);
  assert.equal(currentSeasonId(Date.parse("2026-12-01T00:00:00+02:00")), 2);
  assert.deepEqual(startedSeasons(SEASON_2).map(({ id }) => id), [1, 2]);
});

test("seasons: a listed set from an ended season stays tradeable; promos and the current season are not past", () => {
  assert.equal(isFinishedSet("set-8", SEASON_1), false);
  assert.equal(isFinishedSet("set-8", SEASON_2), true);
  assert.equal(isFinishedSet("party-leaders", SEASON_2), true);
  assert.equal(isFinishedSet("set-9", SEASON_2), false);
  assert.equal(isFinishedSet("special-events", SEASON_2), false);
});

test("packs: only the current season's sets open", () => {
  const set = (id) => ({ id, weight: 10 });
  assert.equal(isPackSetOpen(set("set-8"), null, SEASON_1), true);
  assert.equal(isPackSetOpen(set("set-9"), null, SEASON_1), false);
  assert.equal(isPackSetOpen(set("set-8"), null, SEASON_2), false);
  assert.equal(isPackSetOpen(set("party-leaders"), null, SEASON_2), false);
  assert.equal(isPackSetOpen(set("set-9"), null, SEASON_2), true);
});

test("november odds: a specific Common is 4x and a specific Uncommon 2x a specific Rare", () => {
  const defaults = DEFAULT_PACK_SETS.find(({ id }) => id === "set-9");
  assert.deepEqual(defaults.rarities, { Common: 68, Uncommon: 24, Rare: 8 });
  const cards = [
    ...Array.from({ length: 17 }, (_, i) => ({ id: `c${i}`, releaseSetId: "set-9", rarity: "Common" })),
    ...Array.from({ length: 12 }, (_, i) => ({ id: `u${i}`, releaseSetId: "set-9", rarity: "Uncommon" })),
    ...Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, releaseSetId: "set-9", rarity: "Rare" })),
    { id: "old", releaseSetId: "set-8", rarity: "Common" },
  ];
  const odds = cardPullOdds({
    pack: { sets: [{ id: "set-8", weight: 74 }, { id: "set-9", weight: 100, rarities: defaults.rarities }] },
    cards,
    now: SEASON_2,
  });
  const by = Object.fromEntries(odds.map(({ id, probability }) => [id, probability]));
  assert.equal(by.old, undefined, "a season-1 card no longer drops");
  assert.ok(Math.abs(by.r0 - 0.01) < 1e-9, `specific Rare is 1% (${by.r0})`);
  assert.ok(Math.abs(by.u0 / by.r0 - 2) < 1e-9);
  assert.ok(Math.abs(by.c0 / by.r0 - 4) < 1e-9);
});

test("season roll: archives the level, restarts level and claimed rewards, keeps cards and pending rewards", () => {
  const session = { highestRank: 7, claimedRankRewards: [2, 3, 4, 5, 6], pendingRankRewards: [7], inventory: { A: 2 }, achievementsEarned: { x: "t" } };
  assert.equal(seasonHighestRank(session, 2), 1, "an unrolled season-1 rank reads as level 1 in season 2");
  assert.equal(rollSessionSeason(session, 2, SEASON_2), true);
  assert.deepEqual(session.seasonHistory, [{ season: 1, level: 7, endedAt: new Date(SEASON_2).toISOString() }]);
  assert.equal(session.highestRank, 1);
  assert.deepEqual(session.claimedRankRewards, []);
  assert.deepEqual(session.pendingRankRewards, [7]);
  assert.deepEqual(session.inventory, { A: 2 });
  assert.deepEqual(session.achievementsEarned, { x: "t" });
  assert.equal(session.season, 2);
  assert.equal(rollSessionSeason(session, 2, SEASON_2), false, "rolls once");
  assert.equal(bestLevelEver(session, 2), 7, "avatars keep the best level of any season");
  const fresh = {};
  rollSessionSeason(fresh, 2, SEASON_2);
  assert.deepEqual(fresh.seasonHistory, [], "a player with no season-1 level archives nothing");
  assert.equal(rollSessionSeason({ highestRank: 4 }, 1, SEASON_1), false, "season 1 never rolls");
});

test("progression: season 2 counts November, December, השבעה and סוף השנה cards only; slim and full agree", async () => {
  const shell = await readJson("public/shell.json");
  const studio = await readJson("data/studio-content.json");
  const s1 = shell.seasonIdleCardIds[1];
  const s2 = shell.seasonIdleCardIds[2];
  assert.equal(s2.length, 37 + 33 + 57 + 33 + 49);
  assert.ok(s2.every((id) => id.startsWith("SET9-") || id.startsWith("SET10-") || id.startsWith("SET11-") || id.startsWith("SET12-") || id.startsWith("SET13-")));
  const cards = [
    ...s1.map((id) => ({ id, releaseSetId: "set-5", idleEligible: true, rarity: "Common" })),
    ...s2.map((id) => ({ id, releaseSetId: "set-9", idleEligible: true, rarity: "Common" })),
  ];
  const session = {
    inventory: Object.fromEntries([...s1.slice(0, 60), ...s2.slice(0, 15)].map((id) => [id, 1])),
    instances: [],
    unseenPulls: [],
    highestRank: 10,
  };
  const full = progressionState(session, cards, studio.gameConfig.progression, SEASON_2);
  const slim = slimPublicState(session, shell, SEASON_2).progression;
  for (const p of [full, slim]) {
    assert.equal(p.unique, 15);
    assert.equal(p.level, 3, "15 November cards is level 3; the season-1 rank 10 does not carry over");
  }
  assert.equal(progressionState(session, cards, studio.gameConfig.progression, SEASON_1).level, 10);
});

test("achievements: per-season rows restart, set badges carry their season, season-1 stamps keep their ids", () => {
  const cards = [
    { id: "L1", releaseSetId: "party-leaders", set: "A", idleEligible: true, rarity: "Common" },
    { id: "R1", releaseSetId: "set-8", set: "A", idleEligible: true, rarity: "Rare" },
    { id: "N1", releaseSetId: "set-9", set: "B", idleEligible: true, rarity: "Rare" },
    { id: "N2", releaseSetId: "set-9", set: "B", idleEligible: true, rarity: "Common" },
  ];
  const releaseSets = [{ id: "party-leaders", nameHe: "מנהיגים", order: 1 }, { id: "set-8", nameHe: "צדיקים", order: 14 }, { id: "set-9", nameHe: "נובמבר", order: 15 }];
  const raw = [
    { id: "set-complete", rule: "setComplete", tier: "hard" },
    { id: "register-two", rule: "unique", target: 2, nameHe: "שניים" },
    { id: "rank-two", rule: "rank", target: 2, nameHe: "רמה" },
    { id: "five-leaders", rule: "leaderParties", target: 1 },
    { id: "trade", rule: "trades", target: 1 },
  ];
  const s1Catalog = expandAchievementCatalog(raw, cards, releaseSets, SEASON_1);
  assert.deepEqual(s1Catalog.map(({ id }) => id), ["set-complete:party-leaders", "set-complete:set-8", "register-two", "rank-two", "five-leaders", "trade"]);
  const catalog = expandAchievementCatalog(raw, cards, releaseSets, SEASON_2);
  assert.deepEqual(catalog.map(({ id, season }) => [id, season ?? null]), [
    ["set-complete:party-leaders", 1],
    ["set-complete:set-8", 1],
    ["set-complete:set-9", 2],
    ["register-two", 1],
    ["register-two:s2", 2],
    ["rank-two", 1],
    ["rank-two:s2", 2],
    ["five-leaders", 1],
    ["trade", null],
  ]);
  assert.equal(catalog.find(({ id }) => id === "rank-two:s2").nameHe, "רמה");
  // Two season-1 cards and one November card, rank 3 in season 1, now level 1 in season 2.
  const session = {
    inventory: { L1: 1, R1: 1, N1: 1 },
    instances: [],
    unseenPulls: [],
    highestRank: 1,
    season: 2,
    seasonHistory: [{ season: 1, level: 3 }],
    achievementsEarned: { "register-two": "2026-11-01T00:00:00.000Z" },
  };
  const state = Object.fromEntries(achievementState(session, cards, catalog).achievements.map((badge) => [badge.id, badge]));
  assert.equal(state["register-two"].earned, true, "the season-1 stamp stays");
  assert.equal(state["register-two:s2"].progress, 1, "season 2 counts November cards only");
  assert.equal(state["register-two:s2"].season, 2);
  assert.equal(state["rank-two"].earned, true, "season 1 reads the archived level");
  assert.equal(state["rank-two:s2"].earned, false);
  assert.equal(state["set-complete:set-9"].progress, 1);
  assert.equal(achievementMeasures(session, cards).unique, 3, "the global measure still counts everything");
  const next = { ...session, inventory: { ...session.inventory, N2: 1 } };
  const before = new Set(pendingAchievementStamps(session, cards, catalog));
  assert.deepEqual(pendingAchievementStamps(next, cards, catalog).filter((id) => !before.has(id)).sort(), ["register-two:s2", "set-complete:set-9"]);
});

test("server: a season-1 veteran starts season 2 at level 1, keeps cards, avatars, and badges, and pulls November only", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "season-2-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const clock = { value: SEASON_1 };
  let server;
  const boot = async () => {
    server = createServer(await createKalpiApp({ ...runtimePaths(), dataDir, databaseUrl: null, debugEnabled: false, now: () => clock.value }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  };
  const stop = () => new Promise((resolve) => server.close(resolve));
  const api = async (p, token, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${p}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  await boot();
  const token = (await api("/api/home")).body.token;
  await stop();
  const shell = await readJson("public/shell.json");
  const s1 = shell.seasonIdleCardIds[1];
  const file = path.join(dataDir, "state.json");
  const state = JSON.parse(await readFile(file, "utf8"));
  const iso = new Date(SEASON_1).toISOString();
  Object.assign(state.sessions[token], {
    inventory: Object.fromEntries(s1.slice(0, 30).map((id) => [id, 1])),
    instances: s1.slice(0, 30).map((cardId, i) => ({ instanceId: `seed-${i}`, cardId, finish: "Common", pulledAt: iso, isNew: false, acquiredBy: "idle", seenAt: iso })),
    highestRank: 7,
    claimedRankRewards: [2, 3, 4, 5, 6, 7],
    achievementsEarned: { "rank-three": iso },
  });
  await writeFile(file, JSON.stringify(state));
  clock.value = SEASON_2;
  await boot();
  try {
    const read = (await api("/api/state", token)).body;
    assert.equal(read.progression.level, 1, "a read in season 2 shows the new season's level");
    assert.equal(read.totalCards, 37);
    assert.equal(read.season.current, 2);
    assert.ok(read.avatars.filter(({ unlocked }) => unlocked).length > 1, "season-1 avatars stay unlocked");
    const badges = Object.fromEntries(read.achievements.map((badge) => [badge.id, badge]));
    assert.equal(badges["rank-three"].earned, true);
    assert.equal(badges["rank-three:s2"].earned, false);
    assert.equal(badges["set-complete:set-9"].season, 2);
    // Any write rolls the session; the idle pulls it makes come from November only.
    clock.value = SEASON_2 + 6 * 60 * 60 * 1000;
    const settled = await api("/api/idle/settle", token, {});
    assert.equal(settled.status, 200);
    const saved = JSON.parse(await readFile(file, "utf8")).sessions[token];
    assert.equal(saved.season, 2);
    assert.deepEqual(saved.seasonHistory.map(({ season, level }) => [season, level]), [[1, 7]]);
    assert.equal(Object.keys(saved.inventory).filter((id) => s1.includes(id)).length, 30, "season-1 cards stay owned");
    const pulled = saved.instances.filter(({ instanceId }) => !instanceId.startsWith("seed-"));
    assert.ok(pulled.length > 0, "settle prepared at least one pull");
    assert.ok(pulled.every(({ cardId }) => cardId.startsWith("SET9-")), pulled.map(({ cardId }) => cardId).join(","));
    const after = (await api("/api/state", token)).body;
    assert.deepEqual(after.season.history.map(({ season, level }) => [season, level]), [[1, 7]]);
  } finally {
    await stop();
  }
});

test("collector boards per season count each season's cards only; the all-season board is unchanged", () => {
  const cards = [
    { id: "A", releaseSetId: "set-8", rarity: "Rare" },
    { id: "B", releaseSetId: "set-9", rarity: "Common" },
    { id: "C", releaseSetId: "set-9", rarity: "Rare" },
  ];
  const rows = [
    { entry: { label: "veteran", packs: 50, current: false }, inventory: { A: 1, B: 1 }, numbered: {} },
    { entry: { label: "newcomer", packs: 3, current: true }, inventory: { C: 1 }, numbered: {} },
    { entry: { label: "idle", packs: 0, current: false }, inventory: {}, numbered: {} },
  ];
  const boards = collectorBoardsBySeason(rows, cards, SEASON_2);
  assert.deepEqual(Object.keys(boards), ["1", "2"]);
  assert.deepEqual(boards[1].collectors.map(({ label, stars, rank }) => [label, stars, rank]), [["veteran", 3, 1], ["newcomer", 0, 2]]);
  assert.deepEqual(boards[2].collectors.map(({ label, stars, rank }) => [label, stars, rank]), [["newcomer", 3, 1], ["veteran", 1, 2]]);
  assert.equal(boards[2].yourCollectorRank, 1);
  assert.equal(boards[2].collectorCount, 2, "players with no stars in a season stay off its board");
  assert.deepEqual(Object.keys(collectorBoardsBySeason(rows, cards, SEASON_1)), ["1"]);
});
