import assert from "node:assert/strict";
import { countsBySet, triangleTargets } from "../../scripts/fit-pack-odds.mjs";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { homeIdleReadyCopy, packOf, predictedUnseenCount, waitingPacks } from "../public/idle-countdown.js";
import { prestigeEmblem, prestigeMetal, rankNameAt } from "../public/ranks.js";
import { isFinishedSet, isUpcomingSet, rotationSetIds, SEASONS } from "../public/seasons.js";
import { createKalpiApp } from "../server/app.js";
import { IDLE_INTERVAL_MS, IDLE_PACK_SIZE, IDLE_PACK_SLOTS } from "../server/idle-config.js";
import { climbProgress as climb, startPrestige, upgradePrestige } from "../server/prestige.js";
import { numberedHeldByCard } from "../server/stars.js";
import { creditSeenInstances, INSTANCE_HISTORY, keepRecentInstances } from "../server/inventory-credit.js";
import { runtimePaths } from "../server/runtime.js";

const { appRoot } = runtimePaths();
const readJson = async (rel) => JSON.parse(await readFile(path.join(appRoot, rel), "utf8"));
const DEC_30 = Date.parse("2026-12-30T12:00:00+02:00");
const JAN_1 = Date.parse("2027-01-01T00:00:00+02:00");
const HOUR = 60 * 60 * 1000;

test("rotation: the newest four opened sets; set 13 joins and November finishes at midnight on 1 January", () => {
  assert.deepEqual([...rotationSetIds(DEC_30)].sort(), ["set-10", "set-11", "set-12", "set-9"]);
  assert.deepEqual([...rotationSetIds(JAN_1)].sort(), ["set-10", "set-11", "set-12", "set-13"]);
  assert.equal(isFinishedSet("set-9", JAN_1 - 1), false);
  assert.equal(isFinishedSet("set-9", JAN_1), true);
  assert.equal(isUpcomingSet("set-13", JAN_1 - 1), true);
  assert.equal(isUpcomingSet("set-13", JAN_1), false);
});

test("rotation: the opening times match the release sets' own runtimeAvailableFrom", async () => {
  const studio = await readJson("data/studio-content.json");
  const sets = new Map(studio.gameConfig.releaseSets.map((set) => [set.id, set]));
  const group = SEASONS.find(({ opensAt }) => opensAt);
  for (const [id, at] of Object.entries(group.opensAt)) {
    const from = sets.get(id)?.runtimeAvailableFrom;
    if (from) assert.equal(Date.parse(at), Date.parse(from), id);
  }
});

test("ranks: ראש הממשלה is the last one; the emblem changes with the prestige", () => {
  assert.deepEqual([1, 2, 3].map((level) => rankNameAt(level, ["א", "ראש הממשלה"])), ["א", "ראש הממשלה", "ראש הממשלה"]);
  assert.equal(prestigeEmblem(0), "");
  assert.match(prestigeEmblem(3), />3<\/text>/);
  assert.deepEqual([1, 2, 3, 9, 40].map((count) => prestigeMetal(count).name), ["ארד", "ארד", "כסף", "אודם", "אודם"]);
});

const climbProgress = (session, isEligible) => climb(session, session.inventory, numberedHeldByCard(session), isEligible);

test("prestige: the climb starts from zero and only new cards and numbered copies count", () => {
  const seen = new Date(DEC_30).toISOString();
  const session = {
    inventory: { X: 3, OLD: 1, N: 1 },
    unseenPulls: ["a", "b", "c", "d", "n", "r"],
    instances: [
      { instanceId: "gone", cardId: "TRADED", seenAt: seen },
      { instanceId: "n0", cardId: "N", numberedIndex: 2, seenAt: seen },
      { instanceId: "a", cardId: "X" }, { instanceId: "b", cardId: "Y" }, { instanceId: "c", cardId: "Y" },
      { instanceId: "n", cardId: "X", numberedIndex: 1 }, { instanceId: "r", cardId: "N" },
    ],
  };
  assert.equal(climbProgress(session), 3, "before a prestige the album counts");
  startPrestige(session, DEC_30);
  assert.equal(climbProgress(session), 0, "held cards and numbered copies add nothing");
  creditSeenInstances(session, ["a"], seen);
  assert.equal(climbProgress(session), 0, "a card held before adds nothing when opened again");
  creditSeenInstances(session, ["b"], seen);
  assert.equal(climbProgress(session), 1, "a new card counts");
  creditSeenInstances(session, ["c"], seen);
  assert.equal(climbProgress(session), 1, "its second copy does not");
  creditSeenInstances(session, ["n"], seen);
  assert.equal(climbProgress(session), 2, "a numbered copy counts, also of a card held before");
  creditSeenInstances(session, ["r"], seen);
  assert.equal(climbProgress(session), 3, "the first regular copy of a card held only as numbered is new");
  session.inventory.TRADED = 1;
  assert.equal(climbProgress(session), 3, "a card traded away before the prestige and back adds nothing");
  session.inventory.Z = 1;
  assert.equal(climbProgress(session), 4, "a new card from a trade counts");
  assert.equal(climbProgress(session, (id) => id === "X"), 1, "only cards of the live version");

  delete session.inventory.OLD;
  startPrestige(session, JAN_1);
  session.inventory.OLD = 1;
  assert.equal(session.prestige.count, 2);
  assert.equal(climbProgress(session), 0, "the next prestige starts from zero again, and remembers the cards of the first");
});

test("prestige: one taken before held cards were kept moves to the new count", () => {
  const before = new Date(DEC_30).toISOString();
  const after = new Date(JAN_1 + HOUR).toISOString();
  const session = {
    inventory: { OLD: 2, X: 1, NEW: 1, TRADE: 1, N: 2 },
    instances: [
      { instanceId: "1", cardId: "OLD", seenAt: before }, { instanceId: "2", cardId: "OLD", seenAt: after },
      { instanceId: "3", cardId: "X", seenAt: before }, { instanceId: "4", cardId: "NEW", seenAt: after },
      { instanceId: "5", cardId: "N", numberedIndex: 1, seenAt: before }, { instanceId: "6", cardId: "N", numberedIndex: 2, seenAt: after },
    ],
    prestige: { count: 1, cards: ["OLD", "NEW", "N#6"], at: new Date(JAN_1).toISOString() },
  };
  assert.equal(climbProgress(session), 3);
  assert.equal(upgradePrestige(session), true);
  assert.equal(climbProgress(session), 2, "the new card and the numbered copy stay, the repeat goes");
  assert.deepEqual(session.prestige, { count: 1, at: new Date(JAN_1).toISOString(), held: ["OLD", "TRADE", "X"], numbered: { N: 1 } });
  assert.equal(upgradePrestige(session), false, "once");
  assert.equal(upgradePrestige({ inventory: { X: 1 } }), false, "no prestige, nothing to do");
});

test("pull rates: across the four sets in packs every C beats every UC and every UC beats every R, newest set first", async () => {
  const catalog = await readJson("public/catalog.json");
  const studio = await readJson("data/studio-content.json");
  const weights = new Map(studio.gameConfig.pack.sets.map(({ id, weight }) => [id, weight]));
  const live = [...rotationSetIds(JAN_1)].sort((a, b) => Number(b.slice(4)) - Number(a.slice(4)));
  const total = live.reduce((sum, id) => sum + weights.get(id), 0);
  const chance = (id, rarity) => {
    const cards = catalog.cards.filter((card) => card.releaseSetId === id && card.rarity === rarity).length;
    const perPack = IDLE_PACK_SLOTS.reduce((sum, slot) => sum + slot[rarity] / 100, 0);
    return (perPack * weights.get(id)) / total / cards;
  };
  const order = ["Common", "Uncommon", "Rare"].flatMap((rarity) => live.map((id) => ({ id, rarity, p: chance(id, rarity) })));
  for (let i = 1; i < order.length; i += 1) assert.ok(order[i - 1].p > order[i].p, `${order[i - 1].id} ${order[i - 1].rarity} > ${order[i].id} ${order[i].rarity}`);
  // The triangle: steps of x, 2x/3 and x/3 inside C, UC and R, with gaps of 3x and 2x between them.
  const targets = triangleTargets(countsBySet(catalog.cards, live), 0.045);
  for (const [rarity, wanted] of Object.entries(targets)) {
    wanted.forEach((want, i) => assert.ok(Math.abs((chance(live[i], rarity) * 100) / 3 / want - 1) < 0.05, `${live[i]} ${rarity} is near its place in the triangle`));
  }
});

test("instance history: the trim never drops a numbered copy", () => {
  const list = [{ instanceId: "gold", numberedIndex: 1 }, ...Array.from({ length: INSTANCE_HISTORY + 5 }, (_, i) => ({ instanceId: `i${i}` }))];
  const kept = keepRecentInstances(list);
  assert.equal(kept[0].instanceId, "gold");
  assert.equal(kept.at(-1).instanceId, `i${INSTANCE_HISTORY + 4}`);
  assert.ok(kept.length <= INSTANCE_HISTORY + 1);
});

test("client: one press opens a whole pack, timed or a prize, cards from before packs open together, and the count grows by packs", () => {
  const at = new Date(DEC_30).toISOString();
  const cards = [
    { instanceId: "a", acquiredBy: "idle", pulledAt: at },
    { instanceId: "gift", acquiredBy: "level", pulledAt: at },
    { instanceId: "b", acquiredBy: "idle", pulledAt: at },
    { instanceId: "c", acquiredBy: "idle", pulledAt: new Date(DEC_30 + 1).toISOString() },
  ];
  assert.deepEqual(packOf(cards[0], cards).map(({ instanceId }) => instanceId), ["a", "b"]);
  assert.deepEqual(packOf(cards[1], cards).map(({ instanceId }) => instanceId), ["gift", "c"], "loose cards share a pack");
  const prize = ["x", "y", "z"].map((instanceId) => ({ instanceId, acquiredBy: "rank-3", pulledAt: at }));
  assert.deepEqual(packOf(prize[1], [...cards, ...prize]).map(({ instanceId }) => instanceId), ["x", "y", "z"], "a level-up pack");
  assert.deepEqual(waitingPacks([...prize, ...prize.map((card) => ({ ...card, instanceId: `${card.instanceId}4`, acquiredBy: "rank-4" }))]), 2, "two levels at once are two packs");
  assert.deepEqual(packOf(null, cards), []);
  const state = { unseenCount: 0, idleCapacity: 12, idleIntervalMs: IDLE_INTERVAL_MS, idlePackSize: 3, preparedPulls: [1, 1, 1].map(() => ({ availableAt: at })) };
  assert.equal(predictedUnseenCount(state, { now: DEC_30 }), 3);
  assert.equal(predictedUnseenCount(state, { now: DEC_30 + IDLE_INTERVAL_MS }), 6);
  assert.equal(predictedUnseenCount(state, { now: DEC_30 + 40 * IDLE_INTERVAL_MS }), 12);
});

test("client: the home screen counts packs, and never names loose cards", () => {
  const at = (hour) => new Date(DEC_30 + hour * HOUR).toISOString();
  const pack = (hour) => [0, 1, 2].map((slot) => ({ instanceId: `${hour}-${slot}`, acquiredBy: "idle", pulledAt: at(hour) }));
  const gift = { instanceId: "gift", acquiredBy: "recycle", pulledAt: at(1) };
  const old = { instanceId: "old", acquiredBy: "idle", pulledAt: at(2) };
  assert.deepEqual(waitingPacks([]), 0);
  assert.deepEqual(waitingPacks([...pack(0), gift, ...pack(6), old]), 3, "two single cards make one pack");
  assert.deepEqual(waitingPacks(pack(0), 9), 3, "cards not listed yet count as packs");
  assert.deepEqual(waitingPacks([], 12), 4, "a full warehouse is four packs");
  const loose = Array.from({ length: 5 }, (_, i) => ({ instanceId: `loose${i}`, acquiredBy: "idle", pulledAt: at(20 + i) }));
  assert.equal(waitingPacks([...loose, ...pack(0), ...pack(6), ...pack(12)]), 5, "five cards from the old game are two packs");
  assert.deepEqual(packOf(loose[4], loose).map(({ instanceId }) => instanceId), ["loose3", "loose4"]);
  const title = (cards) => homeIdleReadyCopy({ unseenCount: cards.length, waiting: waitingPacks(cards) }).title;
  assert.equal(title(pack(0)), "יש לכם חבילה שמחכה.");
  assert.equal(title([...pack(0), ...pack(6)]), "יש לכם 2 חבילות שמחכות.");
  assert.equal(title([...pack(0), ...pack(6), gift]), "יש לכם 3 חבילות שמחכות.");
  assert.equal(title([gift]), "יש לכם חבילה שמחכה.");
  assert.equal(title([gift, old]), "יש לכם חבילה שמחכה.");
});

async function harness(t, now) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "pack-rotation-"));
  const clock = { value: now };
  let server;
  const boot = async () => {
    server = createServer(await createKalpiApp({ ...runtimePaths(), dataDir, databaseUrl: null, debugEnabled: false, now: () => clock.value }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  };
  const stop = () => new Promise((resolve) => server.close(resolve));
  t.after(async () => { await stop(); await rm(dataDir, { recursive: true, force: true }); });
  const file = path.join(dataDir, "state.json");
  const api = async (route, token, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  const session = async (token) => JSON.parse(await readFile(file, "utf8")).sessions[token];
  const edit = async (token, patch) => {
    await stop();
    const state = JSON.parse(await readFile(file, "utf8"));
    Object.assign(state.sessions[token], patch);
    await writeFile(file, JSON.stringify(state));
    await boot();
  };
  await boot();
  return { api, clock, session, edit };
}

test("server: every timed pack is Common, then Common/Uncommon, then Uncommon/Rare, from rotation sets only", async (t) => {
  const { api, clock } = await harness(t, JAN_1 + HOUR);
  const catalog = (await api("/api/catalog")).body.cards;
  const byId = new Map(catalog.map((card) => [card.id, card]));
  const token = (await api("/api/home")).body.token;
  const slots = [new Set(), new Set(), new Set()];
  let packs = 0;
  for (let round = 0; round < 12; round += 1) {
    const settled = (await api("/api/idle/settle", token, {})).body;
    const timed = Object.values(Object.groupBy(settled.cards.filter(({ acquiredBy }) => acquiredBy === "idle"), ({ pulledAt }) => pulledAt));
    for (const pack of timed) {
      if (pack.length !== IDLE_PACK_SIZE) continue;
      packs += 1;
      pack.forEach(({ cardId }, slot) => {
        const card = byId.get(cardId);
        assert.ok(rotationSetIds(clock.value).includes(card.releaseSetId), `${cardId} is in rotation`);
        slots[slot].add(card.rarity);
      });
    }
    await api("/api/idle/seen", token, { instanceIds: settled.cards.map(({ instanceId }) => instanceId) });
    clock.value += 4 * IDLE_INTERVAL_MS + 1000;
  }
  assert.ok(packs >= 30, `opened ${packs} packs`);
  assert.deepEqual([...slots[0]], ["Common"]);
  assert.deepEqual([...slots[1]].sort(), ["Common", "Uncommon"]);
  assert.deepEqual([...slots[2]].sort(), ["Rare", "Uncommon"]);
});

test("server: a player's old three-hour queue is honoured, then packs take over", async (t) => {
  const { api, clock, session, edit } = await harness(t, DEC_30);
  const token = (await api("/api/home")).body.token;
  const cards = (await api("/api/catalog")).body.cards.filter(({ releaseSetId }) => releaseSetId === "set-12");
  const old = Array.from({ length: 4 }, (_, i) => ({
    instanceId: `old-${i}`, cardId: cards[i].id, finish: cards[i].rarity, isNew: true, acquiredBy: "idle",
    availableAt: new Date(DEC_30 - 2 * HOUR + i * 3 * HOUR).toISOString(), preparedAt: new Date(DEC_30 - 9 * HOUR).toISOString(),
  }));
  const before = await session(token);
  await edit(token, { preparedPulls: old, nextIdleAt: old[0].availableAt });
  const settled = (await api("/api/idle/settle", token, {})).body;
  assert.ok(settled.cards.some(({ instanceId }) => instanceId === "old-0"), "the card already due is paid out");
  assert.equal(settled.state.unseenCount, (before.unseenPulls?.length || 0) + 1);
  assert.equal(Date.parse(settled.state.nextIdleAt), DEC_30 + HOUR, "the first pack comes when the next old card was due");
  clock.value = DEC_30 + HOUR;
  assert.equal((await api("/api/idle/settle", token, {})).body.newlySettledCount, IDLE_PACK_SIZE);
});

test("server: a prepared pack that lands after its set finished is redrawn from the new rotation", async (t) => {
  const { api, clock, session, edit } = await harness(t, JAN_1 - 2 * HOUR);
  const token = (await api("/api/home")).body.token;
  await api("/api/idle/settle", token, {});
  const november = (await api("/api/catalog")).body.cards.filter(({ releaseSetId, rarity }) => releaseSetId === "set-9" && rarity === "Common");
  const prepared = (await session(token)).preparedPulls.map((entry, i) => ({ ...entry, cardId: november[i % november.length].id }));
  assert.ok(prepared.length >= IDLE_PACK_SIZE);
  await edit(token, { preparedPulls: prepared });
  clock.value = JAN_1 + 30 * HOUR;
  const settled = (await api("/api/idle/settle", token, {})).body;
  const ids = new Set(prepared.map(({ instanceId }) => instanceId));
  const landed = settled.cards.filter(({ pulledAt }) => Date.parse(pulledAt) >= JAN_1);
  assert.ok(landed.length >= IDLE_PACK_SIZE);
  assert.ok(landed.every(({ cardId }) => !cardId.startsWith("SET9-")), `${ids.size} prepared November cards never land in January`);
});

test("server: prestige needs the last rank, keeps the cards and rewards the climb again", async (t) => {
  const { api, clock, session, edit } = await harness(t, JAN_1 + HOUR);
  const token = (await api("/api/home")).body.token;
  assert.equal((await api("/api/prestige", token, {})).status, 409, "too early");
  const cards = (await api("/api/catalog")).body.cards.filter(({ releaseSetId }) => ["set-9", "set-10", "set-11", "set-12"].includes(releaseSetId)).slice(0, 155);
  assert.equal(cards.length, 155);
  const inventory = Object.fromEntries(cards.map(({ id }) => [id, 1]));
  await edit(token, { inventory });
  assert.equal((await api("/api/prestige", token, {})).status, 409, "waiting bonus cards come first");
  let state = (await api("/api/state", token)).body;
  assert.equal(state.progression.canPrestige, false);
  const rarity = new Map((await api("/api/catalog")).body.cards.map((card) => [card.id, card.rarity]));
  for (let i = 0; i < 20 && state.progression.pendingRewards.length; i += 1) {
    const reward = (await api("/api/rewards/level", token, {})).body;
    assert.equal(reward.cards.length, IDLE_PACK_SIZE, "a level-up prize is a normal pack");
    reward.cards.forEach(({ cardId }, slot) => assert.ok(IDLE_PACK_SLOTS[slot][rarity.get(cardId)] > 0, `slot ${slot} keeps its rarity odds`));
    assert.equal(new Set(reward.cards.map(({ acquiredBy, pulledAt }) => `${acquiredBy} ${pulledAt}`)).size, 1);
    state = reward.state;
  }
  assert.equal(state.progression.level, state.progression.totalLevels);
  assert.equal(state.progression.canPrestige, true);

  const owned = state.ownedUnique;
  const held = new Set(Object.keys((await session(token)).inventory));
  const done = await api("/api/prestige", token, {});
  assert.equal(done.status, 201);
  assert.equal(done.body.prestige, 1);
  const after = done.body.state;
  assert.deepEqual([after.progression.level, after.progression.climbed, after.progression.prestige, after.progression.canPrestige], [1, 0, 1, false]);
  assert.equal(after.ownedUnique, owned, "the cards stay");
  assert.ok(after.avatars.every(({ unlocked }) => unlocked), "avatars stay open");
  assert.equal((await api("/api/prestige", token, {})).status, 409, "once per climb");

  // The slim home and the full state tell the same story.
  const home = (await api("/api/home", token)).body.state.progression;
  assert.deepEqual([home.level, home.climbed, home.prestige], [1, 0, 1]);
  const boards = (await api("/api/leaderboards", token)).body.collectorsBySeason;
  assert.deepEqual(boards.prestige.collectors.map(({ prestige, rank, current }) => [prestige, rank, current]), [[1, 1, true]]);

  clock.value += 5 * IDLE_INTERVAL_MS;
  const settled = (await api("/api/idle/settle", token, {})).body;
  const seen = (await api("/api/idle/seen", token, { instanceIds: settled.cards.map(({ instanceId }) => instanceId) })).body;
  assert.deepEqual([settled.state.tradeUnlocked, seen.tradeUnlocked], [true, true], "the market stays open after a prestige");
  state = (await api("/api/state", token)).body;
  const isNew = ({ cardId }) => !held.has(cardId);
  const points = () => new Set(settled.cards.filter(isNew).map(({ cardId }) => cardId)).size + settled.cards.filter(({ numberedIndex, cardId }) => numberedIndex > 0 && !isNew({ cardId })).length;
  assert.equal(state.progression.climbed, points(), "only new cards and numbered copies");
  assert.ok(points() < new Set(settled.cards.map(({ cardId }) => cardId)).size, "the packs held a card that was already in the album");
  const home2 = (await api("/api/home", token)).body.state.progression;
  assert.equal(home2.climbed, state.progression.climbed, "the slim home agrees");
  const fresh = (await api("/api/catalog")).body.cards.filter(({ releaseSetId, id }) => ["set-12", "set-13"].includes(releaseSetId) && !held.has(id)).slice(0, 20);
  const current = await session(token);
  await edit(token, { inventory: { ...current.inventory, ...Object.fromEntries(fresh.map(({ id }) => [id, 1])) } });
  await api("/api/idle/settle", token, {});
  state = (await api("/api/state", token)).body;
  assert.ok(state.progression.level > 1);
  assert.ok(state.progression.pendingRewards.length, "level bonuses are paid again");
  assert.equal((await session(token)).prestige.count, 1);
});

test("a player without a prestige sees a locked emblem with no number", () => {
  assert.equal(prestigeEmblem(0), "");
  assert.doesNotMatch(prestigeEmblem(0, { locked: true }), /<text/);
  assert.match(prestigeEmblem(1), />1<\/text>/);
});

test("client: the full boot keeps what it does not carry (album and invite links) for the same player", async () => {
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /model\.serverState = samePlayer \? \{ \.\.\.model\.serverState, \.\.\.boot\.idleReturn\.state \} : boot\.idleReturn\.state;/);
});
