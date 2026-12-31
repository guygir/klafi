import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createKalpiApp, CARD_HOLDER_SYNC_MS, DAY_MS, IDLE_BACKLOG_CAP, IDLE_INTERVAL_MS, IDLE_PACK_SIZE, IDLE_STARTER_READY, RANK_TITLES, publicPartyRegister } from "../server/app.js";
import { createRuntimeHandler } from "../server/runtime.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const projectRoot = path.resolve(appRoot, "..");

async function start(dataDir, clock, {
  debugEnabled = true,
  quizEnabled = false,
  holderWarm = false,
  tradeUnlockLevel = 0,
  databaseUrl = null,
  studioSecret = null,
  studioContentPath = path.join(appRoot, "data/studio-content.json"),
  cardsPath = path.join(appRoot, "data/cards.json"),
  specialsPath = path.join(appRoot, "data/specials-content.json"),
  presentationContentPath = path.join(appRoot, "data/presentation-content.json"),
  eventsPath = path.join(appRoot, "data/events.json"),
} = {}) {
  const handler = await createKalpiApp({
    dataDir,
    publicDir: path.join(appRoot, "public"),
    cardsPath,
    advocacyPath: path.join(appRoot, "data/advocacy.json"),
    sourcesPath: path.join(appRoot, "data/sources.json"),
    sequencesPath: path.join(appRoot, "data/editorial-sequences.json"),
    samplesPath: path.join(appRoot, "data/editorial-samples.json"),
    demoPackPath: path.join(appRoot, "data/demo-pack.json"),
    studioContentPath,
    specialsPath,
    presentationContentPath,
    eventsPath,
    achievementsPath: path.join(appRoot, "data/achievements.json"),
    avatarsPath: path.join(appRoot, "data/avatars.json"),
    assetsDir: path.join(projectRoot, "docs/design/assets"),
    docsDir: path.join(projectRoot, "docs"),
    debugEnabled,
    quizEnabled,
    holderWarm,
    tradeUnlockLevel,
    databaseUrl,
    studioSecret,
    now: () => clock.value,
    numberedRandom: () => 0.99,
    rng: () => 0,
  });
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    server,
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function api(base, route, { token, method = "GET", body, studio, headers = {} } = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(studio ? { "x-kalpi-studio": studio } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

test("runtime factory builds the same Node handler Vercel uses", async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  const handler = await createRuntimeHandler({ loadDotEnv: false });
  process.env.NODE_ENV = previous;
  assert.equal(typeof handler, "function");
});

test("legitimate players are not blocked by a shared application rate bucket", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-unthrottled-test-"));
  const clock = { value: Date.parse("2026-09-17T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const sessions = await Promise.all(
    Array.from({ length: 25 }, () => api(running.base, "/api/session", { method: "POST" })),
  );
  assert.ok(sessions.every(({ status, body }) => status === 201 && body.token));
});

test("share binder is look-only and does not create a player session", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-share-binder-test-"));
  const clock = { value: Date.parse("2026-09-22T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const landing = await fetch(`${running.base}/share/binder`);
  assert.equal(landing.status, 200);
  const html = await landing.text();
  assert.match(html, /האלבום המלא/);
  assert.match(html, /showcase=1/);
  assert.match(html, /אין כאן שחקן/);
  assert.equal((await fetch(`${running.base}/share/binder`, { method: "HEAD" })).status, 200);

  const catalog = await api(running.base, "/api/catalog");
  const config = await api(running.base, "/api/game-config");
  assert.equal(catalog.status, 200);
  assert.ok(catalog.body.cards.length > 0);
  assert.equal(config.status, 200);
  assert.ok(Array.isArray(config.body.progression?.numberedSets));

  const boards = await api(running.base, "/api/leaderboards");
  const activity = await api(running.base, "/api/activity");
  const holders = await api(running.base, "/api/card-holders");
  assert.equal(boards.status, 200);
  assert.equal(boards.body.collectors.length, 0);
  assert.equal(activity.body.participatingSessions, 0);
  assert.equal(holders.status, 200);
  assert.deepEqual(holders.body.holders, {});
  assert.deepEqual(holders.body.numberedHolders, {});
  assert.deepEqual(holders.body.numberedPulls, []);

  const home = await api(running.base, "/api/home");
  assert.equal(home.status, 200);
  assert.ok(home.body.token);
  const after = await api(running.base, "/api/leaderboards");
  assert.ok(after.body.collectors.length >= 1);
});

test("public binder is a shareable album without the session token", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-public-binder-test-"));
  const clock = { value: Date.parse("2026-09-22T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const created = await api(running.base, "/api/home");
  const token = created.body.token;
  const slug = created.body.state.binderSlug;
  assert.match(String(slug), /^[a-f0-9]{8,32}$/);
  const missing = await api(running.base, "/api/public-binder/not-a-slug");
  assert.equal(missing.status, 404);
  const view = await api(running.base, `/api/public-binder/${slug}`);
  assert.equal(view.status, 200);
  assert.equal(view.body.slug, slug);
  assert.equal(view.body.displayName, created.body.state.displayName);
  assert.equal(view.body.token, undefined);
  assert.ok(view.body.inventory);
  const landing = await fetch(`${running.base}/share/u/${slug}`);
  assert.equal(landing.status, 200);
  const html = await landing.text();
  assert.match(html, /האלבום של/);
  assert.match(html, new RegExp(`binder=${slug}`));
  const boards = await api(running.base, "/api/leaderboards", { token });
  assert.equal(boards.body.collectors[0].binderSlug, slug);
});

test("public binder tells only its own owner that it is theirs (own share link opens the normal binder)", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-own-album-test-"));
  const clock = { value: Date.parse("2026-09-22T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const owner = (await api(running.base, "/api/home")).body;
  const other = (await api(running.base, "/api/home")).body;
  const slug = owner.state.binderSlug;
  const own = await api(running.base, `/api/public-binder/${slug}`, { token: owner.token });
  assert.equal(own.status, 200);
  assert.equal(own.body.isOwner, true);
  const theirs = await api(running.base, `/api/public-binder/${slug}`, { token: other.token });
  assert.equal(theirs.body.isOwner, false);
  const anonymous = await api(running.base, `/api/public-binder/${slug}`);
  assert.equal(anonymous.body.isOwner, false);
  for (const view of [own.body, theirs.body, anonymous.body]) {
    const text = JSON.stringify(view);
    assert.ok(!text.includes(owner.token), "no owner token");
    assert.ok(!text.includes(other.token), "no viewer token");
  }
});

test("client: an own album link opens the normal binder and drops the share param; others stay guest", async () => {
  const js = await readFile(path.join(appRoot, "public/app.js"), "utf8");
  const open = js.slice(js.indexOf("async function openPublicBinder("), js.indexOf("function closePublicBinder("));
  assert.match(open, /if \(payload\?\.isOwner\) \{\n[^]*?model\.guestBinder = null;\n\s+closePublicBinder\(\);\n\s+showView\("binder"\);[^]*?return;\n\s+\}\n\s+model\.guestBinder = payload;/);
  const close = js.slice(js.indexOf("function closePublicBinder("), js.indexOf("function binderInventory("));
  assert.match(close, /url\.searchParams\.delete\("binder"\);/);
  assert.match(close, /history\.replaceState/);
});

test("card holder counts are real session inventories, not fixtures", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-card-holders-test-"));
  const clock = { value: Date.parse("2026-09-22T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const cardId = (await api(running.base, "/api/catalog")).body.cards.find(({ eventOnly }) => !eventOnly).id;
  const first = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const second = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  await api(running.base, "/api/debug/unlock-card", { token: first, method: "POST", body: { cardId } });
  await api(running.base, "/api/debug/unlock-card", { token: second, method: "POST", body: { cardId } });
  const tally = await api(running.base, "/api/card-holders");
  assert.equal(tally.status, 200);
  assert.equal(tally.body.holders[cardId], 2);
  assert.equal(tally.body.numberedHolders[cardId] || 0, 0);
  assert.ok(tally.body.computedAt);
  const third = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  await api(running.base, "/api/debug/unlock-card", { token: third, method: "POST", body: { cardId } });
  const afterGrant = await api(running.base, "/api/card-holders");
  assert.equal(afterGrant.body.holders[cardId], 3, "a new owner invalidates the holder snapshot");
  assert.ok(afterGrant.body.computedAt);
  clock.value += CARD_HOLDER_SYNC_MS + 1;
  const afterTtl = await api(running.base, "/api/card-holders");
  assert.equal(afterTtl.body.holders[cardId], 3);
});

test("public party register keeps Hebrew names without opening Studio", () => {
  const fromStudio = publicPartyRegister({
    parties: [{
      id: "RZ",
      displayNameHe: "הציונות הדתית וזהות",
      displayNameEn: "RZ",
      requestedLetters: ["ט"],
      finalLetters: null,
      letterStatus: "protected",
      filingStatus: "submitted-pending-cec-review",
      asOfDate: "2026-09-09",
      pip: "#6B4A8B",
    }],
  });
  assert.equal(fromStudio[0].displayNameHe, "הציונות הדתית וזהות");
  assert.equal(fromStudio[0].filingStatus, "submitted-pending-cec-review");
  assert.equal(fromStudio[0].letterStatus, "protected");
  assert.equal(fromStudio[0].letterChip, "ballot-letter-rz.png");
  const fromCatalog = publicPartyRegister(null, [
    { set: "SYS", setNameHe: "יסודות" },
    { set: "RZ", setNameHe: "הציונות הדתית וזהות", setName: "Religious Zionism–Zehut", letters: "ט", pip: "#6B4A8B" },
  ]);
  assert.deepEqual(fromCatalog, [{
    id: "RZ",
    displayNameHe: "הציונות הדתית וזהות",
    displayNameEn: "Religious Zionism–Zehut",
    requestedLetters: ["ט"],
    pip: "#6B4A8B",
    letterChip: "ballot-letter-rz.png",
  }]);
});

test("idle settlement caps unseen cards and acknowledges reveals safely", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-idle-test-"));
  const clock = { value: Date.parse("2026-09-10T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const unauthorized = await api(running.base, "/api/idle/settle", { method: "POST" });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.body.error, "INVALID_SESSION");

  const created = await api(running.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  const first = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(first.status, 200);
  assert.equal(first.body.newlySettledCount, IDLE_STARTER_READY);
  assert.equal(first.body.cards.length, IDLE_STARTER_READY);
  assert.equal(first.body.state.unseenCount, IDLE_STARTER_READY);
  assert.equal(first.body.state.idleCapacity, IDLE_BACKLOG_CAP);
  assert.equal(first.body.state.idleStarterReady, IDLE_STARTER_READY);
  assert.equal(first.body.state.preparedPulls.length, IDLE_BACKLOG_CAP - IDLE_STARTER_READY);
  assert.equal(
    Date.parse(first.body.state.preparedPulls[0].availableAt),
    clock.value + IDLE_INTERVAL_MS,
  );
  assert.equal(first.body.state.instances, undefined);
  assert.equal(first.body.state.achievements, undefined);
  assert.equal(first.body.state.idlePullCount, IDLE_STARTER_READY);
  assert.equal(first.body.state.ownedUnique, 0);
  assert.equal(first.body.state.progression.unique, 0);
  assert.equal(first.body.state.progression.level, 1);
  assert.deepEqual(first.body.state.inventory, {});
  const afterGrant = await api(running.base, "/api/state", { token });
  assert.equal(afterGrant.body.achievements.find(({ id }) => id === "first-rip")?.earned, true);
  assert.equal(afterGrant.body.ownedUnique, 0);
  assert.equal(afterGrant.body.progression.unique, 0);
  assert.deepEqual(afterGrant.body.inventory, {});

  const replay = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(replay.body.newlySettledCount, 0);
  assert.equal(replay.body.cards[0].instanceId, first.body.cards[0].instanceId);
  assert.deepEqual(replay.body.state.preparedPulls, first.body.state.preparedPulls);

  clock.value += 30 * 60 * 60 * 1000;
  const capped = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(capped.body.cards.length, IDLE_BACKLOG_CAP);
  assert.equal(capped.body.newlySettledCount, IDLE_BACKLOG_CAP - IDLE_STARTER_READY);
  assert.equal(capped.body.state.preparedPulls.length, 0);
  assert.ok(Date.parse(capped.body.state.nextIdleAt) > clock.value);
  assert.equal(capped.body.state.ownedUnique, 0);
  assert.equal(capped.body.state.progression.unique, 0);
  assert.deepEqual(capped.body.state.progression.pendingRewards, []);

  const seen = await api(running.base, "/api/idle/seen", {
    token,
    method: "POST",
    body: { instanceIds: capped.body.cards.map(({ instanceId }) => instanceId) },
  });
  assert.equal(seen.body.unseenCount, 0);
  assert.ok(seen.body.ownedUnique > 0);
  assert.ok(seen.body.progression.unique > 0);
  assert.ok(Object.keys(seen.body.inventory).length > 0);
  assert.equal(seen.body.achievements.find(({ id }) => id === "first-rip")?.earned, true);

  const uniqueAfterOpen = seen.body.ownedUnique;
  const pendingRanks = [...seen.body.progression.pendingRewards];
  const rewardInstances = [];
  for (const rank of pendingRanks) {
    const headers = { "x-idempotency-key": `level-reward-${rank}` };
    const reward = await api(running.base, "/api/rewards/level", { token, method: "POST", headers });
    assert.equal(reward.status, 201);
    assert.equal(reward.body.rank, rank);
    assert.equal(reward.body.state.ownedUnique, uniqueAfterOpen);
    const replay = await api(running.base, "/api/rewards/level", { token, method: "POST", headers });
    assert.equal(replay.status, 201);
    assert.deepEqual(replay.body, reward.body);
    rewardInstances.push(...reward.body.cards);
  }
  const duplicateReward = await api(running.base, "/api/rewards/level", { token, method: "POST" });
  assert.equal(duplicateReward.status, 409);
  const afterRewards = await api(running.base, "/api/idle/seen", {
    token,
    method: "POST",
    body: { instanceIds: rewardInstances.map(({ instanceId }) => instanceId) },
  });
  assert.ok(afterRewards.body.ownedUnique >= uniqueAfterOpen);

  clock.value += IDLE_INTERVAL_MS;
  const next = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(next.body.newlySettledCount, IDLE_PACK_SIZE);
  assert.equal(next.body.cards.length, IDLE_PACK_SIZE);
});

test("idle settle does not credit unique, level, or faction until the pack is seen", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-idle-seen-credit-"));
  const clock = { value: Date.parse("2026-09-24T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const created = await api(running.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  const faction = await api(running.base, "/api/faction", {
    token,
    method: "POST",
    body: { factionId: "LIK" },
  });
  assert.equal(faction.status, 200);
  const slug = (await api(running.base, "/api/state", { token })).body.binderSlug;
  const settled = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(settled.status, 200);
  assert.equal(settled.body.newlySettledCount, IDLE_STARTER_READY);
  assert.equal(settled.body.state.unseenCount, IDLE_STARTER_READY);
  assert.equal(settled.body.state.ownedUnique, 0);
  assert.equal(settled.body.state.progression.unique, 0);
  assert.equal(settled.body.state.progression.level, 1);
  assert.deepEqual(settled.body.state.inventory, {});

  const afterSettle = await api(running.base, "/api/state", { token });
  assert.equal(afterSettle.body.ownedUnique, 0);
  assert.equal(afterSettle.body.progression.unique, 0);
  assert.equal(afterSettle.body.starCount, 0);
  assert.deepEqual(afterSettle.body.inventory, {});
  const binder = await api(running.base, `/api/public-binder/${slug}`);
  assert.equal(binder.body.ownedUnique, 0);
  const boards = await api(running.base, "/api/leaderboards", { token });
  const collector = boards.body.collectors.find(({ current }) => current);
  assert.equal(collector.ownedUnique, 0);
  assert.equal(collector.stars, 0);
  const lik = boards.body.factions.find(({ partyId }) => partyId === "LIK");
  assert.equal(lik?.stars ?? 0, 0);

  const seen = await api(running.base, "/api/idle/seen", {
    token,
    method: "POST",
    body: { instanceIds: settled.body.cards.map(({ instanceId }) => instanceId) },
  });
  assert.equal(seen.body.unseenCount, 0);
  assert.ok(seen.body.ownedUnique >= 1);
  assert.ok(seen.body.progression.unique >= 1);
  assert.ok(seen.body.starCount > 0);
  assert.equal(Object.values(seen.body.inventory).reduce((sum, count) => sum + count, 0), IDLE_STARTER_READY);
  const opened = await api(running.base, `/api/public-binder/${slug}`);
  assert.equal(opened.body.ownedUnique, seen.body.ownedUnique);
  const afterSeen = await api(running.base, "/api/leaderboards", { token });
  const openedCollector = afterSeen.body.collectors.find(({ current }) => current);
  assert.equal(openedCollector.ownedUnique, seen.body.ownedUnique);
  assert.ok(openedCollector.stars > 0);
  const openedLik = afterSeen.body.factions.find(({ partyId }) => partyId === "LIK");
  assert.equal(openedLik.stars, openedCollector.stars);
});

test("prepared idle pulls ignore client card choices", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-prepared-authority-test-"));
  const clock = { value: Date.parse("2026-09-10T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const created = await api(running.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  const initial = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  const scheduled = initial.body.state.preparedPulls[0];
  clock.value = Date.parse(scheduled.availableAt);

  const settled = await api(running.base, "/api/idle/settle", {
    token,
    method: "POST",
    body: { cardId: "SYS-C-01", instanceId: "client-chosen-instance" },
  });

  assert.equal(settled.body.newlySettledCount, IDLE_PACK_SIZE);
  const pack = settled.body.cards.slice(-IDLE_PACK_SIZE);
  assert.equal(pack[0].instanceId, scheduled.instanceId);
  assert.equal(pack[0].cardId, scheduled.cardId);
  assert.ok(pack.every(({ instanceId }) => instanceId !== "client-chosen-instance"));
});

test("first bootstrap grants three starter pulls and leaves returning idle progress alone", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-idle-starter-"));
  const clock = { value: Date.parse("2026-09-10T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const boot = await api(running.base, "/api/bootstrap");
  assert.equal(boot.status, 200);
  assert.equal(boot.body.idleReturn.newlySettledCount, IDLE_STARTER_READY);
  assert.equal(boot.body.idleReturn.cards.length, IDLE_STARTER_READY);
  assert.equal(boot.body.idleReturn.state.unseenCount, IDLE_STARTER_READY);
  assert.equal(boot.body.idleReturn.state.idlePullCount, IDLE_STARTER_READY);
  assert.equal(boot.body.idleReturn.state.preparedPulls.length, IDLE_BACKLOG_CAP - IDLE_STARTER_READY);
  assert.equal(boot.body.idleReturn.state.idleStarterReady, IDLE_STARTER_READY);
  assert.equal(boot.body.gameConfig.idle.starterReady, IDLE_STARTER_READY);
  assert.equal(boot.body.gameConfig.idle.capacity, IDLE_BACKLOG_CAP);
  assert.equal(boot.body.gameConfig.idle.intervalMs, IDLE_INTERVAL_MS);
  assert.equal(boot.body.idleReturn.state.ownedUnique, 0);
  assert.equal(boot.body.idleReturn.state.progression.unique, 0);
  assert.equal(boot.body.idleReturn.state.progression.level, 1);
  assert.deepEqual(boot.body.idleReturn.state.inventory, {});
  boot.body.idleReturn.state.preparedPulls.forEach((pull, index) => {
    assert.equal(
      Date.parse(pull.availableAt),
      clock.value + ((Math.floor(index / IDLE_PACK_SIZE) + 1) * IDLE_INTERVAL_MS),
      `prepared card ${index + 1} lands with its pack`,
    );
  });
  const replay = await api(running.base, "/api/bootstrap", { token: boot.body.token });
  assert.equal(replay.body.idleReturn.newlySettledCount, 0);
  assert.equal(replay.body.idleReturn.cards.length, IDLE_STARTER_READY);
  assert.deepEqual(
    replay.body.idleReturn.cards.map(({ instanceId }) => instanceId),
    boot.body.idleReturn.cards.map(({ instanceId }) => instanceId),
  );
  assert.deepEqual(replay.body.idleReturn.state.preparedPulls, boot.body.idleReturn.state.preparedPulls);

  const seenStarters = await api(running.base, "/api/idle/seen", {
    token: boot.body.token,
    method: "POST",
    body: { instanceIds: boot.body.idleReturn.cards.map(({ instanceId }) => instanceId) },
  });
  assert.equal(seenStarters.body.unseenCount, 0);
  assert.ok(seenStarters.body.ownedUnique >= 1);
  const afterOpen = await api(running.base, "/api/idle/settle", { token: boot.body.token, method: "POST" });
  assert.equal(afterOpen.body.newlySettledCount, 0);
  assert.equal(afterOpen.body.state.unseenCount, 0);
  assert.equal(Date.parse(afterOpen.body.state.nextIdleAt), clock.value + IDLE_INTERVAL_MS);
  afterOpen.body.state.preparedPulls.slice(0, IDLE_BACKLOG_CAP - IDLE_STARTER_READY).forEach((pull, index) => {
    assert.equal(Date.parse(pull.availableAt), clock.value + ((Math.floor(index / IDLE_PACK_SIZE) + 1) * IDLE_INTERVAL_MS));
  });

  const returningDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-idle-returning-"));
  const returningToken = "returning-idle-token";
  const readyAt = new Date(clock.value).toISOString();
  const nextAt = new Date(clock.value + IDLE_INTERVAL_MS).toISOString();
  await writeFile(path.join(returningDir, "state.json"), JSON.stringify({
    version: 6,
    sessions: {
      [returningToken]: {
        displayName: "שחקן חוזר",
        createdAt: "2026-09-08T12:00:00.000Z",
        nextDailyAt: null,
        dryPacks: 0,
        packCount: 0,
        inventory: {},
        instances: [{
          instanceId: "already-ready",
          cardId: "LIK-M01-Q01",
          finish: "Base",
          pulledAt: readyAt,
          isNew: true,
          acquiredBy: "idle",
          seenAt: null,
        }],
        packs: [],
        eventCounts: {},
        factionId: null,
        tradeCount: 0,
        eventClaims: {},
        favorites: [],
        highestRank: 1,
        idleAnchorAt: readyAt,
        nextIdleAt: nextAt,
        unseenPulls: ["already-ready"],
        preparedPulls: [{
          instanceId: "prepared-next",
          cardId: "LIK-M01-Q01",
          finish: "Base",
          isNew: false,
          acquiredBy: "idle",
          availableAt: nextAt,
          preparedAt: readyAt,
        }],
        idleDuplicateStreak: 0,
        idlePullCount: 1,
      },
    },
    analytics: { events: [] },
    trades: [],
    factions: {},
  }));
  const returning = await start(returningDir, clock);
  t.after(async () => {
    await returning.close();
    await rm(returningDir, { recursive: true, force: true });
  });
  const settled = await api(returning.base, "/api/idle/settle", { token: returningToken, method: "POST" });
  assert.equal(settled.status, 200);
  assert.equal(settled.body.newlySettledCount, 0);
  assert.equal(settled.body.cards.length, 1);
  assert.equal(settled.body.cards[0].instanceId, "already-ready");
  assert.equal(settled.body.state.unseenCount, 1);
  assert.equal(settled.body.state.idlePullCount, 1);
  assert.equal(Date.parse(settled.body.state.nextIdleAt), clock.value + IDLE_INTERVAL_MS);
  // The old one-card slot becomes a whole pack at the same time; packs fill the queue up to the cap.
  const prepared = settled.body.state.preparedPulls;
  assert.equal(prepared.filter(({ availableAt }) => availableAt === nextAt).length, IDLE_PACK_SIZE);
  assert.equal(prepared.length, 4 * IDLE_PACK_SIZE);
});

test("starter pulls stay inside the idle warehouse cap, cadence, and credit-on-seen rules", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-idle-warehouse-"));
  const clock = { value: Date.parse("2026-09-10T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const created = await api(running.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  const faction = await api(running.base, "/api/faction", {
    token,
    method: "POST",
    body: { factionId: "LIK" },
  });
  assert.equal(faction.status, 200);
  const first = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(first.body.newlySettledCount, IDLE_STARTER_READY);
  assert.equal(first.body.state.unseenCount, IDLE_STARTER_READY);
  assert.ok(first.body.state.unseenCount <= IDLE_BACKLOG_CAP);
  assert.equal(first.body.state.ownedUnique, 0);
  assert.equal(first.body.state.progression.level, 1);
  assert.deepEqual(first.body.state.inventory, {});
  const boards = await api(running.base, "/api/leaderboards", { token });
  assert.equal(boards.body.collectors.find(({ current }) => current).ownedUnique, 0);
  assert.equal(boards.body.factions.find(({ partyId }) => partyId === "LIK")?.stars ?? 0, 0);

  clock.value += (IDLE_BACKLOG_CAP - IDLE_STARTER_READY) * IDLE_INTERVAL_MS;
  const filled = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(filled.body.state.unseenCount, IDLE_BACKLOG_CAP);
  assert.equal(filled.body.newlySettledCount, IDLE_BACKLOG_CAP - IDLE_STARTER_READY);
  assert.equal(filled.body.state.preparedPulls.length, 0);
  assert.ok(Date.parse(filled.body.state.nextIdleAt) > clock.value);

  clock.value += IDLE_INTERVAL_MS;
  const overCap = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(overCap.body.newlySettledCount, 0);
  assert.equal(overCap.body.state.unseenCount, IDLE_BACKLOG_CAP);
  assert.ok(overCap.body.state.unseenCount <= IDLE_BACKLOG_CAP);

  const opened = await api(running.base, "/api/idle/seen", {
    token,
    method: "POST",
    body: { instanceIds: overCap.body.cards.map(({ instanceId }) => instanceId) },
  });
  assert.equal(opened.body.unseenCount, 0);
  assert.ok(opened.body.ownedUnique >= 1);
  assert.ok(opened.body.progression.unique >= 1);
  assert.equal(
    Object.values(opened.body.inventory).reduce((sum, count) => sum + count, 0),
    IDLE_BACKLOG_CAP,
  );
  const afterOpen = await api(running.base, "/api/leaderboards", { token });
  assert.ok(afterOpen.body.collectors.find(({ current }) => current).ownedUnique >= 1);
  assert.ok((afterOpen.body.factions.find(({ partyId }) => partyId === "LIK")?.stars ?? 0) > 0);
});

test("bug reports stay public and fail closed without GitHub", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-bugs-"));
  const clock = { value: Date.parse("2026-09-17T12:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const missing = await api(running.base, "/api/bugs", { method: "POST", body: { text: "הכפתור לא עובד" } });
  assert.equal(missing.status, 503);
  assert.equal(missing.body.error, "BUG_REPORT_UNCONFIGURED");
  const empty = await api(running.base, "/api/bugs", { method: "POST", body: { text: "" } });
  assert.ok([400, 503].includes(empty.status));
});

test("correction reports persist once and remain reviewable", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-report-test-"));
  const clock = { value: Date.parse("2026-09-17T12:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false, studioSecret: "review-secret" });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const created = await api(running.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  const catalog = await api(running.base, "/api/catalog");
  const report = {
    reportId: "report-retry-001",
    cardId: catalog.body.cards[0].id,
    category: "source",
    details: "הקישור למקור אינו נפתח.",
    pagePath: "/?view=binder",
  };
  const first = await api(running.base, "/api/reports", { token, method: "POST", body: report });
  const replay = await api(running.base, "/api/reports", { token, method: "POST", body: report });
  assert.equal(first.status, 202);
  assert.equal(first.body.replayed, false);
  assert.equal(replay.body.replayed, true);

  const hidden = await api(running.base, "/api/studio/reports");
  assert.equal(hidden.status, 404);
  const queue = await api(running.base, "/api/studio/reports", { studio: "review-secret" });
  assert.equal(queue.status, 200);
  assert.equal(queue.body.reports.length, 1);
  assert.equal(queue.body.reports[0].status, "open");

  const resolved = await api(running.base, `/api/studio/reports/${report.reportId}`, {
    studio: "review-secret",
    method: "POST",
    body: { status: "resolved", reviewerNote: "המקור תוקן ונבדק." },
  });
  assert.equal(resolved.status, 200);
  const reviewed = await api(running.base, "/api/studio/reports", { studio: "review-secret" });
  assert.equal(reviewed.body.reports[0].status, "resolved");

  const nameReport = {
    reportId: "report-name-001",
    category: "name",
    details: "שם מדווח: בדיקה פוגענית בטבלה",
    pagePath: "/?view=growth",
  };
  const named = await api(running.base, "/api/reports", { token, method: "POST", body: nameReport });
  assert.equal(named.status, 202);
  const queueAfter = await api(running.base, "/api/studio/reports", { studio: "review-secret" });
  assert.equal(queueAfter.body.reports.length, 2);
  assert.ok(queueAfter.body.reports.some(({ category }) => category === "name"));
});

test("legacy sessions migrate into the capped idle queue without losing inventory", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-idle-migration-"));
  const clock = { value: Date.parse("2026-09-10T18:00:00.000Z") };
  const token = "legacy-session-token";
  await writeFile(path.join(dataDir, "state.json"), JSON.stringify({
    version: 4,
    sessions: {
      [token]: {
        displayName: "שחקן ותיק",
        createdAt: "2026-09-08T12:00:00.000Z",
        nextDailyAt: null,
        dryPacks: 0,
        packCount: 0,
        inventory: { "LIK-M01-Q01": 1 },
        instances: [],
        packs: [],
        eventCounts: {},
        factionId: null,
        tradeCount: 0,
        eventClaims: {},
        favorites: [],
        highestRank: 8,
      },
    },
    analytics: { events: [] },
    trades: [],
    factions: {},
  }));
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const settled = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(settled.status, 200);
  assert.equal(settled.body.cards.length, IDLE_BACKLOG_CAP);
  assert.ok(settled.body.state.inventory["LIK-M01-Q01"] >= 1);
  assert.deepEqual(Object.keys(settled.body.state.inventory), ["LIK-M01-Q01"]);
  assert.equal(settled.body.state.progression.level, 8, "catalog changes never demote an earned rank");
  assert.ok(Date.parse(settled.body.state.nextIdleAt) > clock.value);
});

test("players can see and accept open trades from other collectors", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-trade-test-"));
  const clock = { value: Date.parse("2026-09-10T18:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const catalog = (await api(running.base, "/api/catalog")).body.cards.filter(({ eventOnly }) => !eventOnly);
  const [offered, wanted] = catalog.slice(0, 2);
  const ownerToken = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const accepterToken = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  await api(running.base, "/api/profile", {
    token: ownerToken,
    method: "POST",
    body: { displayName: "מציע בדיקה" },
  });
  await api(running.base, "/api/debug/unlock-card", {
    token: ownerToken,
    method: "POST",
    body: { cardId: offered.id },
  });
  await api(running.base, "/api/debug/unlock-card", {
    token: accepterToken,
    method: "POST",
    body: { cardId: wanted.id },
  });
  const created = await api(running.base, "/api/trades", {
    token: ownerToken,
    method: "POST",
    body: { offeredCardId: offered.id, wantedCardId: wanted.id },
  });
  assert.equal(Date.parse(created.body.trade.expiresAt) - Date.parse(created.body.trade.createdAt), 7 * 24 * 60 * 60 * 1000);
  // Trying to double-offer the single owned copy is rejected (copy already reserved).
  const overReserved = await api(running.base, "/api/trades", {
    token: ownerToken,
    method: "POST",
    body: { offeredCardId: offered.id, wantedCardId: wanted.id },
  });
  assert.equal(overReserved.status, 400);
  assert.ok(Array.isArray(created.body.trades));
  // Player can hold up to 3 concurrent open offers; a 4th is blocked with ACTIVE_TRADE_EXISTS.
  const extraCards = catalog.slice(2, 6);
  for (const extra of extraCards.slice(0, 3)) {
    await api(running.base, "/api/debug/unlock-card", { token: ownerToken, method: "POST", body: { cardId: extra.id } });
  }
  const secondSlot = await api(running.base, "/api/trades", {
    token: ownerToken,
    method: "POST",
    body: { offeredCardId: extraCards[0].id, wantedCardId: wanted.id },
  });
  assert.equal(secondSlot.status, 201);
  const thirdSlot = await api(running.base, "/api/trades", {
    token: ownerToken,
    method: "POST",
    body: { offeredCardId: extraCards[1].id, wantedCardId: wanted.id },
  });
  assert.equal(thirdSlot.status, 201);
  const fourthSlot = await api(running.base, "/api/trades", {
    token: ownerToken,
    method: "POST",
    body: { offeredCardId: extraCards[2].id, wantedCardId: wanted.id },
  });
  assert.equal(fourthSlot.status, 409);
  assert.equal(fourthSlot.body.error, "ACTIVE_TRADE_EXISTS");
  const visible = await api(running.base, "/api/trades", { token: accepterToken });
  const offer = visible.body.trades.find(({ tradeId }) => tradeId === created.body.trade.tradeId);
  assert.equal(offer.ownerLabel, "מציע בדיקה");
  assert.equal(offer.ownedByCurrent, false);
  assert.equal(offer.canAccept, true);
  const accepted = await api(running.base, `/api/trades/${offer.tradeId}/accept`, {
    token: accepterToken,
    method: "POST",
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.state.inventory[offered.id], 1);
  assert.deepEqual(accepted.body.state.pendingTradeNotices || [], []);
  const ownerState = await api(running.base, "/api/state", { token: ownerToken });
  assert.equal(ownerState.body.inventory[wanted.id], 1);
  assert.equal(ownerState.body.inventory[offered.id], undefined);
  assert.equal(ownerState.body.pendingTradeNotices.length, 1);
  assert.equal(ownerState.body.pendingTradeNotices[0].receivedCardId, wanted.id);
  assert.equal(ownerState.body.pendingTradeNotices[0].givenCardId, offered.id);
  assert.equal(ownerState.body.pendingTradeNotices[0].tradeId, offer.tradeId);
  assert.match(ownerState.body.pendingTradeNotices[0].accepterName, /שחקן/);
  assert.equal(ownerState.body.pendingTradeNotices[0].ownerName, "מציע בדיקה");
  const ownerHome = await api(running.base, "/api/home", { token: ownerToken });
  assert.equal(ownerHome.body.state.pendingTradeNotices.length, 1);
  assert.equal(ownerHome.body.state.pendingTradeNotices[0].id, ownerState.body.pendingTradeNotices[0].id);
  const missingAck = await api(running.base, "/api/trades/notices/ack", {
    token: ownerToken,
    method: "POST",
    body: {},
  });
  assert.equal(missingAck.status, 400);
  const ack = await api(running.base, "/api/trades/notices/ack", {
    token: ownerToken,
    method: "POST",
    body: { id: ownerState.body.pendingTradeNotices[0].id },
  });
  assert.equal(ack.status, 200);
  assert.deepEqual(ack.body.state.pendingTradeNotices, []);
  const afterAck = await api(running.base, "/api/state", { token: ownerToken });
  assert.deepEqual(afterAck.body.pendingTradeNotices, []);
});

test("a wanted card from a held or zero-weight set is rejected", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-trade-held-test-"));
  const clock = { value: Date.parse("2026-09-10T18:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const cards = (await api(running.base, "/api/catalog")).body.cards.filter(({ eventOnly }) => !eventOnly);
  const offered = cards.find((card) => card.releaseSetId === "party-leaders");
  const openWanted = cards.find((card) => card.releaseSetId === "party-slot-2");
  const held = (await api(running.base, "/api/catalog")).body.cards.find((card) => card.releaseSetId === "decisions" || card.releaseSetId === "records");
  assert.ok(offered && openWanted && held);
  const token = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  await api(running.base, "/api/debug/unlock-card", { token, method: "POST", body: { cardId: offered.id } });
  const rejected = await api(running.base, "/api/trades", {
    token,
    method: "POST",
    body: { offeredCardId: offered.id, wantedCardId: held.id },
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.error, "WANTED_NOT_PULLABLE");
  const accepted = await api(running.base, "/api/trades", {
    token,
    method: "POST",
    body: { offeredCardId: offered.id, wantedCardId: openWanted.id },
  });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.trade.wantedCardId, openWanted.id);
});

test("in season 2 a trade can still ask for a season-1 card", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-trade-past-season-"));
  const clock = { value: Date.parse("2026-12-02T12:00:00+02:00") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const all = (await api(running.base, "/api/catalog")).body.cards;
  const offered = all.find((card) => card.releaseSetId === "set-9");
  const seasonOne = all.find((card) => card.releaseSetId === "set-8");
  assert.ok(offered && seasonOne);
  const token = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  await api(running.base, "/api/debug/unlock-card", { token, method: "POST", body: { cardId: offered.id } });
  const pastTrade = await api(running.base, "/api/trades", {
    token,
    method: "POST",
    body: { offeredCardId: offered.id, wantedCardId: seasonOne.id },
  });
  assert.equal(pastTrade.status, 201);
  assert.equal(pastTrade.body.trade.wantedCardId, seasonOne.id);
});

test("hiding another player's trade keeps it open for everyone else", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-trade-hide-test-"));
  const clock = { value: Date.parse("2026-09-10T18:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const [offered, wanted] = (await api(running.base, "/api/catalog")).body.cards.filter(({ eventOnly }) => !eventOnly).slice(0, 2);
  const owner = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const viewer = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const other = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  await api(running.base, "/api/debug/unlock-card", { token: owner, method: "POST", body: { cardId: offered.id } });
  const created = await api(running.base, "/api/trades", {
    token: owner,
    method: "POST",
    body: { offeredCardId: offered.id, wantedCardId: wanted.id },
  });
  assert.equal(created.status, 201);
  const tradeId = created.body.trade.tradeId;
  const ownHide = await api(running.base, `/api/trades/${tradeId}/hide`, { token: owner, method: "POST" });
  assert.equal(ownHide.status, 404);
  const hidden = await api(running.base, `/api/trades/${tradeId}/hide`, { token: viewer, method: "POST" });
  assert.equal(hidden.status, 200);
  assert.equal(hidden.body.trades.some((trade) => trade.tradeId === tradeId), false);
  const again = await api(running.base, "/api/trades", { token: viewer });
  assert.equal(again.body.trades.some((trade) => trade.tradeId === tradeId), false);
  const ownerList = await api(running.base, "/api/trades", { token: owner });
  const ownerTrade = ownerList.body.trades.find((trade) => trade.tradeId === tradeId);
  assert.equal(ownerTrade.status, "open");
  assert.equal(ownerTrade.ownedByCurrent, true);
  const otherList = await api(running.base, "/api/trades", { token: other });
  assert.equal(otherList.body.trades.some((trade) => trade.tradeId === tradeId && trade.status === "open"), true);
});

test("only one concurrent accepter can complete a trade", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-trade-race-test-"));
  const clock = { value: Date.parse("2026-09-10T18:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const [offered, wanted] = (await api(running.base, "/api/catalog")).body.cards.filter(({ eventOnly }) => !eventOnly).slice(0, 2);
  const owner = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const accepterA = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const accepterB = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  await api(running.base, "/api/debug/unlock-card", { token: owner, method: "POST", body: { cardId: offered.id } });
  await api(running.base, "/api/debug/unlock-card", { token: accepterA, method: "POST", body: { cardId: wanted.id } });
  await api(running.base, "/api/debug/unlock-card", { token: accepterB, method: "POST", body: { cardId: wanted.id } });
  const created = await api(running.base, "/api/trades", {
    token: owner,
    method: "POST",
    body: { offeredCardId: offered.id, wantedCardId: wanted.id },
  });
  const results = await Promise.all([accepterA, accepterB].map((token) =>
    api(running.base, `/api/trades/${created.body.trade.tradeId}/accept`, { token, method: "POST" })));
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  const states = await Promise.all([owner, accepterA, accepterB].map((token) => api(running.base, "/api/state", { token })));
  assert.equal(states[0].body.inventory[wanted.id], 1);
  assert.equal(states.slice(1).filter(({ body }) => body.inventory[offered.id] === 1).length, 1);
  assert.equal(states.slice(1).filter(({ body }) => body.inventory[wanted.id] === 1).length, 1);
});

test("server owns sessions, idle pulls, inventory, and persistence", async (t) => {
  assert.equal(RANK_TITLES.length, 15);
  assert.equal(new Set(RANK_TITLES).size, 15);
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-test-"));
  const clock = { value: Date.parse("2026-09-03T12:00:00.000Z") };
  let running = await start(dataDir, clock);
  t.after(async () => {
    if (running) await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const catalog = await api(running.base, "/api/catalog");
  assert.equal(catalog.status, 200);
  assert.ok(catalog.body.cards.length > 100);
  assert.equal(new Set(catalog.body.cards.filter(({ set, eventOnly }) => set !== "SYS" && !eventOnly).map(({ set }) => set)).size, 15);
  assert.ok(catalog.body.cards.every(({ titleHe, setNameHe, typeHe, displayCode }) => titleHe && setNameHe && typeHe && displayCode));
  const specials = await api(running.base, "/api/specials");
  assert.equal(specials.status, 200);
  assert.equal(specials.body.sets.length, 8);
  assert.ok(specials.body.cards.length >= 17);
  assert.ok(specials.body.sets.every(({ packEligible }) => packEligible === false));
  assert.ok(specials.body.cards.some(({ id }) => id === "REC-BEN-GVIR-LEGAL-01"));
  assert.ok(specials.body.cards.some(({ id }) => id === "MIN-REGEV-TRAVEL-01"));
  const presentation = await api(running.base, "/api/presentation/content");
  assert.equal(presentation.status, 200);
  assert.equal(presentation.body.deckId, "poc-response");
  const editorial = await api(running.base, "/api/editorial");
  assert.equal(editorial.status, 200);
  assert.equal(editorial.body.advocacy.editorialPolicy.realActivityOnly, true);
  assert.equal(editorial.body.samples[0].contentStatus, "draft-secondary-source");
  assert.equal(editorial.body.debugEnabled, true);

  const page = await fetch(`${running.base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html/);
  const pageHtml = await page.text();
  assert.match(pageHtml, /פתיחת חבילה/);
  assert.match(pageHtml, /כל שש שעות מגיעה חבילה של שלושה קלפים/);
  const sharePage = await fetch(`${running.base}/share/LIK-M01-Q01`);
  assert.equal(sharePage.status, 200);
  assert.match(sharePage.headers.get("content-type"), /^text\/html/);
  const shareHtml = await sharePage.text();
  assert.match(shareHtml, /property="og:image"/);
  assert.match(shareHtml, /og:title" content="קְלָפִי · /);
  assert.match(shareHtml, /card=LIK-M01-Q01/);
  const binderShare = await fetch(`${running.base}/share/binder`);
  assert.equal(binderShare.status, 200);
  assert.match(binderShare.headers.get("content-type"), /^text\/html/);
  const binderHtml = await binderShare.text();
  assert.match(binderHtml, /og:title" content="קְלָפִי · האלבום המלא"/);
  assert.match(binderHtml, /showcase=1/);
  assert.match(binderHtml, /אין כאן שחקן/);
  assert.equal((await fetch(`${running.base}/share/not-a-card`)).status, 404);
  const clientScript = await fetch(`${running.base}/app.js?v=test`);
  assert.match(clientScript.headers.get("cache-control"), /no-cache/);
  const stylesheet = await fetch(`${running.base}/styles.css?v=test`);
  assert.match(stylesheet.headers.get("cache-control"), /no-cache/);

  const heroArt = await fetch(`${running.base}/design-assets/hero-art-kalpi.png`);
  assert.equal(heroArt.status, 200);
  assert.equal(heroArt.headers.get("content-type"), "image/png");
  const likudSymbolArt = await fetch(`${running.base}/design-assets/hero-art-memchetlammed.png`);
  assert.equal(likudSymbolArt.status, 200);
  assert.equal(catalog.body.cards.find(({ id }) => id === "LIK-S-01").artKey, "hero-art-memchetlammed.png");
  const klafiPack = await fetch(`${running.base}/design-assets/pack-wrapper-klafi.png`);
  assert.equal(klafiPack.status, 200);
  assert.equal(klafiPack.headers.get("content-type"), "image/png");
  const packVideoRange = await fetch(`${running.base}/design-assets/pack-rip-seedance-v01.mp4`, {
    headers: { range: "bytes=0-31" },
  });
  assert.equal(packVideoRange.status, 206);
  assert.equal(packVideoRange.headers.get("content-type"), "video/mp4");
  assert.equal(packVideoRange.headers.get("accept-ranges"), "bytes");
  assert.match(packVideoRange.headers.get("content-range"), /^bytes 0-31\/\d+$/);
  assert.equal((await packVideoRange.arrayBuffer()).byteLength, 32);

  const created = await api(running.base, "/api/session", { method: "POST" });
  assert.equal(created.status, 201);
  const token = created.body.token;
  const initialState = await api(running.base, "/api/state", { token });
  assert.match(initialState.body.displayName, /^שחקן /);
  assert.equal(initialState.body.starCount, 0);
  const renamed = await api(running.base, "/api/profile", {
    token,
    method: "POST",
    body: { displayName: "גיא בדיקה" },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.displayName, "גיא בדיקה");
  const invalidName = await api(running.base, "/api/profile", {
    token,
    method: "POST",
    body: { displayName: "<script>" },
  });
  assert.equal(invalidName.status, 400);

  const demo = await api(running.base, "/api/packs/demo", { token, method: "POST" });
  assert.equal(demo.status, 200);
  assert.equal(demo.body.mode, "demo");
  assert.equal(demo.body.cards.length, 6);
  assert.ok(demo.body.cards.every(({ cardId }) => catalog.body.cards.some(({ id }) => id === cardId)));
  const stateAfterDemo = await api(running.base, "/api/state", { token });
  assert.equal(stateAfterDemo.body.packCount, 0);
  assert.deepEqual(stateAfterDemo.body.inventory, {});
  assert.equal(stateAfterDemo.body.progression.level, 1);
  assert.equal(stateAfterDemo.body.progression.totalLevels, 15);
  assert.equal(stateAfterDemo.body.progression.rank, "אזרח סקרן");
  assert.equal(stateAfterDemo.body.progression.nextRank, "קורא כותרות");

  const bibiDemo = await api(running.base, "/api/packs/bibi-demo", { token, method: "POST" });
  assert.equal(bibiDemo.status, 201);
  assert.equal(bibiDemo.body.mode, "bibi-demo");
  assert.equal(bibiDemo.body.cards[0].cardId, "LIK-M01-Q01");
  assert.deepEqual(
    bibiDemo.body.cards.map(({ cardId }) => catalog.body.cards.find(({ id }) => id === cardId).rarity),
    ["Uncommon", "Uncommon", "Rare", "Common", "Common", "Uncommon"],
  );
  const stateAfterBibiDemo = await api(running.base, "/api/state", { token });
  assert.deepEqual(
    ["LIK-M01-Q01", "LIK-M01-Q02", "LIK-M01-Q03"].map((cardId) => stateAfterBibiDemo.body.inventory[cardId]),
    [1, 1, 1],
  );
  assert.equal(stateAfterBibiDemo.body.packCount, 0, "debug pack must not affect real pack activity");
  assert.ok(stateAfterBibiDemo.body.starCount >= 6);
  assert.equal(stateAfterBibiDemo.body.progression.rank, "אזרח סקרן");
  assert.equal(stateAfterBibiDemo.body.progression.nextRank, "קורא כותרות");

  const unauthorized = await api(running.base, "/api/state");
  assert.equal(unauthorized.status, 401);

  const faction = await api(running.base, "/api/faction", {
    token,
    method: "POST",
    body: { factionId: "LIK" },
  });
  assert.equal(faction.status, 200);
  assert.equal(faction.body.factionId, "LIK");
  const homeAfterFaction = await api(running.base, "/api/home", { token });
  assert.equal(homeAfterFaction.body.state.factionId, "LIK");

  const pull = await api(running.base, "/api/packs/daily", {
    token,
    method: "POST",
    body: { cards: ["FAKE-1/1"] },
  });
  assert.equal(pull.status, 201);
  assert.equal(pull.body.cards.length, 6);
  assert.ok(pull.body.cards.every(({ cardId }) => catalog.body.cards.some(({ id }) => id === cardId)));
  assert.ok(pull.body.cards.every(({ cardId }) => cardId !== "FAKE-1/1"));

  const ownedCardId = pull.body.cards[0].cardId;
  const tracked = await api(running.base, "/api/events", {
    token,
    method: "POST",
    body: { type: "back_completed", cardId: ownedCardId, count: 999999, factionValue: 999999 },
  });
  assert.equal(tracked.status, 201);

  const rejectedMetric = await api(running.base, "/api/events", {
    token,
    method: "POST",
    body: { type: "faction_total_override", count: 999999 },
  });
  assert.equal(rejectedMetric.status, 400);

  const notOwned = catalog.body.cards.find(({ id }) => !pull.body.cards.some(({ cardId }) => cardId === id));
  const rejectedShare = await api(running.base, "/api/events", {
    token,
    method: "POST",
    body: { type: "share_created", cardId: notOwned.id },
  });
  assert.equal(rejectedShare.status, 403);

  const stateAfterPull = await api(running.base, "/api/state", { token });
  const singleCopyCardId = Object.entries(stateAfterPull.body.inventory).find(([, count]) => count === 1)?.[0];
  assert.ok(singleCopyCardId);
  const rejectedGift = await api(running.base, "/api/events", {
    token,
    method: "POST",
    body: { type: "gift_preview_created", cardId: singleCopyCardId },
  });
  assert.equal(rejectedGift.status, 403);

  const tradeTarget = catalog.body.cards.find(({ id }) => !pull.body.cards.some(({ cardId }) => cardId === id));
  const tradeCreated = await api(running.base, "/api/trades", {
    token,
    method: "POST",
    body: { offeredCardId: ownedCardId, wantedCardId: tradeTarget.id },
  });
  assert.equal(tradeCreated.status, 201);
  assert.equal(tradeCreated.body.trade.status, "open");
  const tradeMatched = await api(running.base, `/api/trades/${tradeCreated.body.trade.tradeId}/simulate-accept`, {
    token,
    method: "POST",
  });
  assert.equal(tradeMatched.status, 200);
  assert.equal(tradeMatched.body.trade.status, "matched-demo");
  assert.equal(tradeMatched.body.state.inventory[tradeTarget.id], 1);
  assert.equal(tradeMatched.body.state.achievements.find(({ id }) => id === "trade-match").earned, true);

  const activity = await api(running.base, "/api/activity");
  assert.equal(activity.body.counts.pack_opened, 1);
  assert.equal(activity.body.counts.back_completed, 1);
  assert.equal(activity.body.counts.share_created, undefined);
  const leaderboards = await api(running.base, "/api/leaderboards", { token });
  assert.equal(leaderboards.status, 200);
  const currentCollector = leaderboards.body.collectors.find(({ current }) => current);
  assert.ok(currentCollector?.avatarId);
  assert.equal(typeof currentCollector.visitStreak, "number");
  const currentDaily = leaderboards.body.dailyChallenge.leaders.find(({ current }) => current);
  assert.ok(currentDaily?.avatarId);
  assert.equal(typeof currentDaily.visitStreak, "number");
  const community = await api(running.base, "/api/community", { token });
  assert.equal(community.status, 200);
  assert.equal(community.body.specialWindow, null);
  assert.equal(community.body.leaderboards.dailyChallenge.day, leaderboards.body.dailyChallenge.day);
  assert.ok(Array.isArray(community.body.trades.trades));
  assert.equal(community.body.activity.counts.pack_opened, 1);
  assert.equal(typeof community.body.activity.todayPulse?.day, "string");
  assert.equal(typeof community.body.activity.todayPulse?.packs, "number");
  assert.equal(typeof community.body.activity.todayPulse?.users, "number");
  const likFaction = leaderboards.body.factions.find(({ partyId }) => partyId === "LIK");
  assert.ok(likFaction);
  assert.equal(likFaction.stars, currentCollector.stars);
  assert.equal(likFaction.packs, currentCollector.stars);
  assert.ok(likFaction.members.some(({ current }) => current));
  assert.equal(leaderboards.body.dailyChallenge.day, "2026-09-03");
  assert.equal(leaderboards.body.dailyChallenge.targetPartyId, "LIK");
  assert.equal(leaderboards.body.dailyChallenge.targetPartyNameHe, catalog.body.cards.find(({ set }) => set === leaderboards.body.dailyChallenge.targetPartyId)?.setNameHe);
  assert.match(leaderboards.body.dailyChallenge.targetPartyNameHe, /[א-ת]/);
  const currentChallengeEntry = leaderboards.body.dailyChallenge.leaders.find(({ current }) => current);
  assert.equal(currentChallengeEntry.label, "גיא בדיקה");
  const expectedChallengeCards = pull.body.cards
    .filter(({ cardId }) => catalog.body.cards.find(({ id }) => id === cardId)?.set === leaderboards.body.dailyChallenge.targetPartyId)
    .length;
  assert.equal(currentChallengeEntry.cards, expectedChallengeCards);

  const blocked = await api(running.base, "/api/packs/daily", { token, method: "POST" });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, "PACK_NOT_READY");

  const state = await api(running.base, "/api/state", { token });
  assert.equal(state.status, 200);
  assert.equal(state.body.packAvailable, false);
  assert.equal(Object.values(state.body.inventory).reduce((sum, count) => sum + count, 0), 12);
  assert.equal(state.body.progression.unique, 0, "future release cards do not advance active progression");

  const reset = await api(running.base, "/api/debug/reset-pack", { token, method: "POST" });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.packAvailable, true);
  assert.equal(reset.body.nextDailyAt, null);

  const secondUser = await api(running.base, "/api/session", { method: "POST" });
  const secondState = await api(running.base, "/api/state", { token: secondUser.body.token });
  assert.deepEqual(secondState.body.inventory, {});

  await running.close();
  running = null;
  running = await start(dataDir, clock);
  const restored = await api(running.base, "/api/state", { token });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.packCount, 1);
  assert.equal(restored.body.displayName, "גיא בדיקה");

  clock.value += DAY_MS;
  const tomorrow = await api(running.base, "/api/packs/daily", { token, method: "POST" });
  assert.equal(tomorrow.status, 201);
  const tomorrowBoards = await api(running.base, "/api/leaderboards", { token });
  assert.equal(tomorrowBoards.body.dailyChallenge.targetPartyId, "LIK");
  assert.equal(leaderboards.body.dailyChallenge.targetPartyId, "LIK");
});

test("active event grants one persistent Special card per day", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-event-test-"));
  const shipped = JSON.parse(await readFile(path.join(appRoot, "data/events.json"), "utf8"));
  const eventsPath = path.join(dataDir, "events-active.json");
  await writeFile(eventsPath, JSON.stringify({
    ...shipped,
    events: shipped.events.map((event) => (
      event.id === "aces-launch-2026" ? { ...event, status: "active" } : event
    )),
  }));
  const clock = { value: Date.parse("2026-09-10T09:00:00.000Z") };
  const running = await start(dataDir, clock, { eventsPath });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const created = await api(running.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  const events = await api(running.base, "/api/events", { token });
  const active = events.body.events.find(({ active }) => active);
  assert.equal(active.id, "aces-launch-2026");
  assert.equal(active.cards.length, 2);
  const pulled = await api(running.base, `/api/events/${active.id}/pull`, { token, method: "POST" });
  assert.equal(pulled.status, 201);
  assert.equal(pulled.body.cards.length, 1);
  assert.equal(pulled.body.cards[0].finish, "Promotion");
  const blocked = await api(running.base, `/api/events/${active.id}/pull`, { token, method: "POST" });
  assert.equal(blocked.status, 409);
  const state = await api(running.base, "/api/state", { token });
  assert.equal(state.body.inventory[pulled.body.cards[0].cardId], 1);
  clock.value += DAY_MS;
  const tomorrow = await api(running.base, `/api/events/${active.id}/pull`, { token, method: "POST" });
  assert.equal(tomorrow.status, 201);
});

test("local debug unlock grants one selected Binder card idempotently", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-unlock-test-"));
  const clock = { value: Date.parse("2026-09-10T09:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const created = await api(running.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  const cardId = "REC-BEN-GVIR-LEGAL-01";
  const unlocked = await api(running.base, "/api/debug/unlock-card", {
    token,
    method: "POST",
    body: { cardId },
  });
  assert.equal(unlocked.status, 200);
  assert.equal(unlocked.body.inventory[cardId], 1);
  assert.equal(unlocked.body.instances.find(({ cardId: id }) => id === cardId).acquiredBy, "debug-unlock");
  const repeated = await api(running.base, "/api/debug/unlock-card", {
    token,
    method: "POST",
    body: { cardId },
  });
  assert.equal(repeated.body.inventory[cardId], 1);
});

test("favorites persist per player and require card ownership", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-favorites-test-"));
  const clock = { value: Date.parse("2026-09-10T09:00:00.000Z") };
  let running = await start(dataDir, clock);
  t.after(async () => {
    if (running) await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const first = await api(running.base, "/api/session", { method: "POST" });
  const second = await api(running.base, "/api/session", { method: "POST" });
  const cardId = "REC-BEN-GVIR-LEGAL-01";
  const blocked = await api(running.base, "/api/favorites", {
    token: first.body.token,
    method: "POST",
    body: { cardId, favorite: true },
  });
  assert.equal(blocked.status, 409);
  await api(running.base, "/api/debug/unlock-card", {
    token: first.body.token,
    method: "POST",
    body: { cardId },
  });
  const favorited = await api(running.base, "/api/favorites", {
    token: first.body.token,
    method: "POST",
    body: { cardId, favorite: true },
  });
  assert.deepEqual(favorited.body.favorites, [cardId]);
  assert.deepEqual((await api(running.base, "/api/state", { token: second.body.token })).body.favorites, []);

  await running.close();
  running = await start(dataDir, clock);
  assert.deepEqual((await api(running.base, "/api/state", { token: first.body.token })).body.favorites, [cardId]);
});

test("Studio reads publicly and saves one card atomically only in debug mode", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-studio-test-"));
  const studioContentPath = path.join(dataDir, "studio-content.json");
  const cardsPath = path.join(dataDir, "cards.json");
  const specialsPath = path.join(dataDir, "specials-content.json");
  const presentationContentPath = path.join(dataDir, "presentation-content.json");
  await copyFile(path.join(appRoot, "data/studio-content.json"), studioContentPath);
  await copyFile(path.join(appRoot, "data/cards.json"), cardsPath);
  await copyFile(path.join(appRoot, "data/specials-content.json"), specialsPath);
  await copyFile(path.join(appRoot, "data/presentation-content.json"), presentationContentPath);
  const clock = { value: Date.parse("2026-09-09T12:00:00.000Z") };
  let running = await start(dataDir, clock, { studioContentPath, cardsPath, specialsPath, presentationContentPath });
  t.after(async () => {
    if (running) await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const content = await api(running.base, "/api/studio/content");
  assert.equal(content.status, 200);
  assert.equal(content.body.parties.length, 15);
  assert.equal(content.body.members.length, 51);
  const catalog = await api(running.base, "/api/catalog");
  const targetRuntime = catalog.body.cards.find(({ type }) => type === "Quote");
  const targetMember = content.body.members.find(({ quoteSlots }) => quoteSlots.some(({ id }) => id === targetRuntime.id));
  const target = targetMember.quoteSlots.find(({ id }) => id === targetRuntime.id);
  const created = await api(running.base, "/api/session", { method: "POST" });
  const changedQuote = `${target.quote.displayText} בדיקת פרסום`;
  const changedArt = "test-runtime-art.png";
  const saved = await api(running.base, "/api/studio/content", {
    token: created.body.token,
    method: "POST",
    body: {
      memberId: targetMember.id,
      cardId: target.id,
      patch: {
        quote: { displayText: changedQuote },
        art: { artKey: changedArt },
        editorial: { flavor: "test symbolic prop" },
      },
      memberPatch: { identityReference: { status: "test-reviewed" } },
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.card.editorial.flavor, "test symbolic prop");
  assert.equal(saved.body.identityReference.status, "test-reviewed");
  assert.equal(saved.body.runtimeCard.walkout.text, changedQuote);
  assert.equal(saved.body.runtimeCard.artKey, changedArt);
  assert.equal(saved.body.runtimeCard.displayCode, targetMember.slot === 1 ? "ראש-01" : "משנה-01");

  const liveCatalog = await api(running.base, "/api/catalog");
  const liveCard = liveCatalog.body.cards.find(({ id }) => id === target.id);
  assert.equal(liveCard.walkout.text, changedQuote);
  assert.equal(liveCard.artKey, changedArt);
  const studioOnDisk = JSON.parse(await readFile(studioContentPath, "utf8"));
  const memberOnDisk = studioOnDisk.members.find(({ id }) => id === targetMember.id);
  assert.equal(memberOnDisk.quoteSlots.find(({ id }) => id === target.id).quote.displayText, changedQuote);
  const cardsOnDisk = JSON.parse(await readFile(cardsPath, "utf8"));
  assert.equal(cardsOnDisk.find(({ id }) => id === target.id).artKey, changedArt);

  const changedRecord = "15 כתבי אישום · בדיקת Studio";
  const savedSpecial = await api(running.base, "/api/studio/specials", {
    token: created.body.token,
    method: "POST",
    body: {
      cardId: "REC-BEN-GVIR-LEGAL-01",
      patch: { displayText: changedRecord, contentStatus: "approved" },
    },
  });
  assert.equal(savedSpecial.status, 200);
  assert.equal(savedSpecial.body.runtimeCard.walkout.kind, "fact");
  assert.equal(savedSpecial.body.runtimeCard.walkout.text, changedRecord);
  assert.equal(
    JSON.parse(await readFile(specialsPath, "utf8")).cards.find(({ id }) => id === "REC-BEN-GVIR-LEGAL-01").displayText,
    changedRecord,
  );
  const savedPresentation = await api(running.base, "/api/presentation/content", {
    token: created.body.token,
    method: "POST",
    body: { fields: { "s01-t001": "כותרת מצגת לבדיקה" } },
  });
  assert.equal(savedPresentation.status, 200);
  assert.equal(savedPresentation.body.fields["s01-t001"], "כותרת מצגת לבדיקה");

  await running.close();
  running = await start(dataDir, clock, { studioContentPath, cardsPath, specialsPath, presentationContentPath });
  const restartedCatalog = await api(running.base, "/api/catalog");
  assert.equal(restartedCatalog.body.cards.find(({ id }) => id === target.id).walkout.text, changedQuote);
  assert.equal(restartedCatalog.body.cards.find(({ id }) => id === "REC-BEN-GVIR-LEGAL-01").walkout.text, changedRecord);
  assert.equal((await api(running.base, "/api/presentation/content")).body.fields["s01-t001"], "כותרת מצגת לבדיקה");
});

test("Studio reveal timing is global, validated, and survives restart", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-config-test-"));
  const studioContentPath = path.join(dataDir, "studio-content.json");
  await copyFile(path.join(appRoot, "data/studio-content.json"), studioContentPath);
  const clock = { value: Date.parse("2026-09-09T12:00:00.000Z") };
  let running = await start(dataDir, clock, { studioContentPath });
  t.after(async () => {
    if (running) await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const initial = await api(running.base, "/api/game-config");
  assert.equal(initial.status, 200);
  assert.equal(initial.body.visual.theme, "pack-v2");
  const created = await api(running.base, "/api/session", { method: "POST" });
  const timing = { quote: 75, party: 640, name: 510, portrait: 890 };
  const visual = { theme: "classic-v1", cardFrame: "classic-v1", density: "compact-v1", quoteReveal: "fade-v1" };
  const saved = await api(running.base, "/api/studio/config", {
    token: created.body.token,
    method: "POST",
    body: { revealTiming: timing, visual },
  });
  assert.deepEqual(saved.body.revealTiming, timing);
  assert.deepEqual(saved.body.visual, visual);
  assert.deepEqual((await api(running.base, "/api/game-config")).body.revealTiming, timing);

  await running.close();
  running = await start(dataDir, clock, { studioContentPath });
  const persisted = (await api(running.base, "/api/game-config")).body;
  assert.deepEqual(persisted.revealTiming, timing);
  assert.deepEqual(persisted.visual, visual);
});

test("Studio mutation endpoint is hidden when debug mode is disabled", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-studio-prod-test-"));
  const studioContentPath = path.join(dataDir, "studio-content.json");
  await copyFile(path.join(appRoot, "data/studio-content.json"), studioContentPath);
  const running = await start(dataDir, { value: Date.parse("2026-09-09T12:00:00.000Z") }, {
    debugEnabled: false,
    studioContentPath,
  });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const created = await api(running.base, "/api/session", { method: "POST" });
  assert.equal((await api(running.base, "/api/studio/content")).status, 404);
  assert.equal((await api(running.base, "/api/presentation/content")).status, 404);
  const boot = await api(running.base, "/api/bootstrap", { token: created.body.token });
  assert.equal(boot.status, 200);
  assert.equal(boot.body.studioContent, null);
  assert.equal(boot.body.gameConfig.parties.find(({ id }) => id === "RZ").displayNameHe, "הציונות הדתית וזהות");
  assert.equal(boot.body.gameConfig.pack.sets.find(({ id }) => id === "party-leaders").weight, 28);
  assert.equal(boot.body.gameConfig.pack.sets.find(({ id }) => id === "party-slot-2").weight, 27);
  assert.equal(boot.body.gameConfig.pack.sets.find(({ id }) => id === "set-5").weight, 50);
  assert.equal(boot.body.gameConfig.pack.sets.find(({ id }) => id === "set-6").weight, 37);
  assert.equal(boot.body.gameConfig.pack.sets.find(({ id }) => id === "set-7").weight, 58);
  assert.equal(boot.body.gameConfig.pack.sets.find(({ id }) => id === "set-8").weight, 74);
  assert.deepEqual(boot.body.gameConfig.pack.sets.find(({ id }) => id === "set-8").rarities, { Common: 652, Uncommon: 256, Rare: 93 });
  assert.deepEqual(boot.body.gameConfig.pack.sets.find(({ id }) => id === "party-leaders").rarities, { Common: 135, Uncommon: 48, Rare: 17 });
  assert.deepEqual(boot.body.gameConfig.pack.sets.find(({ id }) => id === "set-5").rarities, { Common: 135, Uncommon: 48, Rare: 17 });
  assert.deepEqual(boot.body.gameConfig.pack.current.sets.map(({ id }) => id), []);
  assert.ok(boot.body.catalog.cards.length);
  assert.ok(boot.body.idleReturn.state);
  const publicConfig = await api(running.base, "/api/game-config");
  assert.equal(publicConfig.status, 200);
  const rz = publicConfig.body.parties.find(({ id }) => id === "RZ");
  assert.equal(rz.displayNameHe, "הציונות הדתית וזהות");
  const publicBoards = await api(running.base, "/api/leaderboards", { token: created.body.token });
  assert.equal(publicBoards.body.dailyChallenge.targetPartyId, null);
  assert.equal(publicBoards.body.dailyChallenge.targetPartyNameHe, null);
  assert.deepEqual(publicBoards.body.dailyChallenge.leaders, []);
  assert.equal((await fetch(`${running.base}/project-docs/presentation/poc-response/index.html`)).status, 404);
  const health = await fetch(`${running.base}/api/health`);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  const response = await api(running.base, "/api/studio/content", {
    token: created.body.token,
    method: "POST",
    body: { memberId: "YSR-M01", cardId: "YSR-M01-Q01", patch: { review: { contentStatus: "approved" } } },
  });
  assert.equal(response.status, 404);
  const configResponse = await api(running.base, "/api/studio/config", {
    token: created.body.token,
    method: "POST",
    body: { revealTiming: { quote: 1, party: 2, name: 3, portrait: 4 } },
  });
  assert.equal(configResponse.status, 404);
  const specialResponse = await api(running.base, "/api/studio/specials", {
    token: created.body.token,
    method: "POST",
    body: { cardId: "REC-BEN-GVIR-LEGAL-01", patch: { displayText: "blocked" } },
  });
  assert.equal(specialResponse.status, 404);
  const unlockResponse = await api(running.base, "/api/debug/unlock-card", {
    token: created.body.token,
    method: "POST",
    body: { cardId: "REC-BEN-GVIR-LEGAL-01" },
  });
  assert.equal(unlockResponse.status, 404);
  const presentationResponse = await api(running.base, "/api/presentation/content", {
    token: created.body.token,
    method: "POST",
    body: { fields: { "s01-t001": "blocked" } },
  });
  assert.equal(presentationResponse.status, 404);
});

test("home route creates a guest session without the full catalog", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-home-route-"));
  const clock = { value: Date.parse("2026-09-15T12:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const home = await api(running.base, "/api/home");
  assert.equal(home.status, 200);
  assert.match(home.body.token, /^[0-9a-f-]{36}$/i);
  assert.ok(home.body.state.displayName);
  assert.equal(home.body.state.loginStreak, 0);
  assert.equal(home.body.state.visitStreak, 1);
  assert.equal(home.body.state.streakCalendar.day, 1);
  assert.equal(home.body.state.streakCalendar.showPopup, false, "no calendar popup on a player's first day");
  assert.equal(home.body.state.progression.rank, "אזרח סקרן");
  assert.equal(home.body.catalog, undefined);
  assert.equal(typeof home.body.state.inventory, "object");
  const again = await api(running.base, "/api/home", { token: home.body.token });
  assert.equal(again.body.token, home.body.token);
  assert.equal(again.body.state.loginStreak, 0);
  assert.equal(again.body.state.visitStreak, 1);
  clock.value = Date.parse("2026-09-16T12:00:00.000Z");
  const nextDay = await api(running.base, "/api/home", { token: home.body.token });
  assert.equal(nextDay.body.state.loginStreak, 0);
  assert.equal(nextDay.body.state.visitStreak, 2);
  assert.equal(nextDay.body.state.streakCalendar.day, 2);
  assert.equal(nextDay.body.state.streakCalendar.showPopup, true, "day 2 auto-opens the calendar");
  const league = await api(running.base, "/api/leagues", {
    token: home.body.token,
    method: "POST",
    body: { name: "רצף" },
  });
  assert.equal(league.status, 201);
  assert.equal(league.body.league.members.find((entry) => entry.current).visitStreak, 2);
  const boards = await api(running.base, "/api/leaderboards", { token: home.body.token });
  assert.equal(boards.body.collectors.find((entry) => entry.current).visitStreak, 2);
  const warm = await api(running.base, "/api/warm");
  assert.deepEqual(warm, { status: 200, body: { status: "ready" } });
  const holders = await api(running.base, "/api/card-holders");
  assert.equal(holders.status, 200);
  assert.ok(holders.body.computedAt);
});

test("first enter of a Jerusalem day stamps the visit calendar and grants reward days", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-streak-calendar-"));
  const clock = { value: Date.parse("2026-09-21T07:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const home = await api(running.base, "/api/home");
  const token = home.body.token;
  assert.equal(home.body.state.visitStreak, 1);
  assert.equal(home.body.state.loginStreak, 0);
  assert.equal(home.body.state.streakCalendar.showPopup, false);
  assert.equal(home.body.state.streakCalendar.days.length, 35);
  assert.equal(home.body.state.streakCalendar.days[0].date, "2026-09-27");
  assert.equal(home.body.state.streakCalendar.days[0].checked, false);
  assert.equal(home.body.state.streakCalendar.days[0].reward, null);
  assert.equal(home.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-01").reward.stars, 1);
  assert.equal(home.body.state.streakCalendar.days.find((cell) => cell.election).date, "2026-10-27");
  assert.deepEqual(home.body.state.streakCalendar.days.find((cell) => cell.election).reward, {
    kind: "pack",
    label: "יום",
    sublabel: "הבחירות",
    cardId: "PROMO-ELECTION-0629-01",
  });
  assert.equal(home.body.state.streakCalendar.ladder[0].runDay, 1);
  assert.equal(home.body.state.streakCalendar.ladder[0].reward, null);
  assert.equal(home.body.state.streakCalendar.ladder[1].runDay, 2);
  assert.equal(home.body.state.streakCalendar.ladder[1].reward.stars, 1);
  assert.equal(home.body.state.streakCalendar.ladder[2].runDay, 4);
  assert.equal(home.body.state.streakCalendar.ladder[2].reward.stars, 1);
  assert.equal(home.body.state.streakCalendar.nextDatePrize.date, "2026-10-01");
  assert.equal(home.body.state.streakCalendar.nextDatePrize.wait, 10);
  assert.equal(home.body.state.streakCalendar.nextDatePrize.reward.stars, 1);
  const peek = await api(running.base, "/api/state", { token });
  assert.equal(peek.body.visitStreak, 1);
  const ack = await api(running.base, "/api/streak/ack", { token, method: "POST" });
  assert.equal(ack.status, 200);
  assert.equal(ack.body.state.streakCalendar.showPopup, false);
  let latest = home;
  for (let offset = 1; offset <= 18; offset += 1) {
    const day = new Date(Date.parse("2026-09-21T07:00:00.000Z") + offset * 24 * 60 * 60 * 1000);
    const iso = day.toISOString().slice(0, 10);
    clock.value = Date.parse(`${iso}T07:00:00.000Z`);
    latest = await api(running.base, "/api/home", { token });
    if (latest.body.state.visitStreak !== 6) continue;
    const rung = latest.body.state.streakCalendar.ladder[0];
    assert.equal(rung.runDay, 6);
    assert.equal(rung.reward.kind, "pack");
    assert.equal(rung.claimed, true);
    assert.equal(rung.opened, false, "day 6 pack stays unopened at grant");
    const beforeOpen = await api(running.base, "/api/state", { token });
    const granted = (beforeOpen.body.instances || []).find((item) => item.acquiredBy === "streak-6");
    assert.ok(granted, "day 6 grants a streak pack");
    assert.equal(granted.seenAt, null, "a streak pack is not stamped seen until it is opened");
    const storedNow = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
    assert.equal(storedNow.sessions[token].unseenPulls.includes(granted.instanceId), false);
    const openedPack = await api(running.base, "/api/streak/open", { token, method: "POST", body: { day: 6 } });
    assert.equal(openedPack.status, 200);
    assert.equal(openedPack.body.mode, "streak-pack");
    assert.equal(openedPack.body.cards.length, IDLE_PACK_SIZE);
    assert.ok(openedPack.body.cards.every(({ seenAt }) => seenAt), "the whole pack is credited");
    assert.equal(openedPack.body.state.streakCalendar.ladder[0].opened, true);
    const copies = openedPack.body.state.inventory[openedPack.body.cards[0].cardId];
    const openedAgain = await api(running.base, "/api/streak/open", { token, method: "POST", body: { day: 6 } });
    assert.equal(openedAgain.body.already, true);
    const afterOpen = await api(running.base, "/api/state", { token });
    assert.equal(afterOpen.body.inventory[openedPack.body.cards[0].cardId], copies);
  }
  const dayFive = latest;
  assert.equal(dayFive.body.state.visitStreak, 19);
  assert.equal(dayFive.body.state.streakCalendar.day, 19);
  assert.equal(dayFive.body.state.streakCalendar.ladder[0].runDay, 19);
  assert.equal(dayFive.body.state.streakCalendar.ladder[0].reward, null);
  assert.equal(dayFive.body.state.streakCalendar.ladder[0].held, undefined);
  assert.equal(dayFive.body.state.streakCalendar.ladder[1].runDay, 20);
  assert.equal(dayFive.body.state.streakCalendar.ladder[1].reward.stars, 2);
  assert.equal(dayFive.body.state.streakCalendar.ladder[2].runDay, 22);
  assert.equal(dayFive.body.state.streakCalendar.ladder[2].reward.kind, "pack");
  assert.equal(dayFive.body.state.streakCalendar.nextDatePrize.date, "2026-10-09");
  assert.equal(dayFive.body.state.streakCalendar.nextDatePrize.waiting, true);
  assert.equal(dayFive.body.state.streakCalendar.nextDatePrize.reward.stars, 2);
  assert.equal(dayFive.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-09").current, true);
  assert.equal(dayFive.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-09").claimed, false);
  assert.equal(dayFive.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-09").opened, false);
  assert.equal(dayFive.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-02").claimed, false);
  assert.equal(dayFive.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-01").claimed, false);
  assert.deepEqual(
    dayFive.body.state.streakCalendar.days.filter((cell) => cell.checked).map((cell) => cell.date),
    ["2026-09-27", "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"],
  );
  const state = await api(running.base, "/api/state", { token });
  const finishOf = (acquiredBy) => (state.body.instances || []).find((item) => item.acquiredBy === acquiredBy)?.finish;
  for (const acquiredBy of ["streak-2", "streak-4", "streak-8"]) {
    assert.equal(finishOf(acquiredBy), "Common", acquiredBy);
  }
  assert.equal(finishOf("streak-14"), "Uncommon");
  assert.equal(finishOf("streak-19"), undefined);
  assert.equal(finishOf("streak-5"), undefined);
  assert.equal(finishOf("date-2026-10-01"), undefined);
  assert.equal(finishOf("date-2026-10-03"), undefined);
  assert.equal(finishOf("date-2026-10-09"), undefined);
  assert.equal(finishOf("date-2026-10-10"), undefined);
  const streakPull = (state.body.instances || []).find((item) => item.acquiredBy === "streak-6");
  assert.ok(streakPull, "day 6 grants a streak pack");
  assert.ok(streakPull.seenAt, "opening the day 6 pack stamps seenAt");
  const stored = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  assert.equal(stored.sessions[token].unseenPulls.includes(streakPull.instanceId), false);
  assert.equal(stored.sessions[token].pendingStreakReward, null);
  const yesterday = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2026-10-01" } });
  assert.equal(yesterday.status, 200);
  assert.equal(yesterday.body.already, true);
  assert.equal(yesterday.body.cards, undefined);
  const dateOpened = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2026-10-09" } });
  assert.equal(dateOpened.status, 200);
  assert.equal(dateOpened.body.already, undefined);
  assert.equal(dateOpened.body.mode, "streak-card");
  assert.equal(dateOpened.body.cards[0].finish, "Uncommon");
  assert.equal(dateOpened.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-09").opened, true);
  assert.equal(dateOpened.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-09").claimed, true);
  assert.equal(dateOpened.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-01").claimed, false);
  assert.equal(dateOpened.body.state.unseenCount, dayFive.body.state.unseenCount);
  const copiesAfter = dateOpened.body.state.inventory[dateOpened.body.cards[0].cardId];
  const dateAgain = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2026-10-09" } });
  assert.equal(dateAgain.status, 200);
  assert.equal(dateAgain.body.already, true);
  const afterReplay = await api(running.base, "/api/state", { token });
  assert.equal(afterReplay.body.inventory[dateOpened.body.cards[0].cardId], copiesAfter);
  clock.value = Date.parse("2026-10-11T07:00:00.000Z");
  const missed = await api(running.base, "/api/home", { token });
  assert.equal(missed.body.state.visitStreak, 1);
  assert.deepEqual(
    missed.body.state.streakCalendar.days.filter((cell) => cell.checked).map((cell) => cell.date),
    // 2026-10-11 is the bonus day: its V waits until the bonus gift is taken.
    ["2026-09-27", "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"],
  );
  assert.equal(missed.body.state.streakCalendar.days.some((cell) => cell.date.startsWith("2026-11")), false);
  assert.equal(missed.body.state.streakCalendar.days.find((cell) => cell.date === "2026-10-10").checked, false);
  const missedState = await api(running.base, "/api/state", { token });
  const missedFinish = (acquiredBy) => (missedState.body.instances || []).find((item) => item.acquiredBy === acquiredBy);
  assert.ok(missedFinish("date-2026-10-09"));
  assert.equal(missedFinish("date-2026-10-01"), undefined);
  assert.equal(missedFinish("date-2026-10-10"), undefined);
  assert.equal(missedFinish("date-2026-10-11"), undefined);
});

test("bootstrap creates a guest session in one request", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-boot-session-"));
  const running = await start(dataDir, { value: Date.parse("2026-09-15T12:00:00.000Z") }, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const boot = await api(running.base, "/api/bootstrap");
  assert.equal(boot.status, 200);
  assert.match(boot.body.token, /^[0-9a-f-]{36}$/i);
  assert.ok(boot.body.idleReturn.state.displayName);
  assert.equal(boot.body.studioContent, null);
  const again = await api(running.base, "/api/bootstrap", { token: boot.body.token });
  assert.equal(again.body.token, boot.body.token);
  assert.equal(again.body.idleReturn.state.displayName, boot.body.idleReturn.state.displayName);
});

test("production Studio opens with STUDIO_SECRET for unlock and set calendar", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-studio-secret-"));
  const studioContentPath = path.join(dataDir, "studio-content.json");
  await copyFile(path.join(appRoot, "data/studio-content.json"), studioContentPath);
  const running = await start(dataDir, { value: Date.parse("2026-09-15T12:00:00.000Z") }, {
    debugEnabled: false,
    studioSecret: "ops-test-secret",
    studioContentPath,
  });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const boot = await api(running.base, "/api/bootstrap", { studio: "ops-test-secret" });
  assert.equal(boot.status, 200);
  assert.equal(boot.body.studioContent.studioEnabled, true);
  const token = boot.body.token;
  const denied = await api(running.base, "/api/studio/config", {
    token,
    method: "POST",
    body: { revealTiming: { quote: 1, party: 2, name: 3, portrait: 4 } },
  });
  assert.equal(denied.status, 404);
  const saved = await api(running.base, "/api/studio/config", {
    token,
    studio: "ops-test-secret",
    method: "POST",
    body: {
      revealTiming: { quote: 80, party: 0, name: 600, portrait: 400 },
      releaseSets: [{ id: "party-slot-2", runtimeState: "active", runtimeAvailableFrom: "2026-09-15T00:00:00.000Z" }],
      pack: {
        sets: [
          { id: "party-leaders", weight: 70, rarities: { Common: 70, Uncommon: 25, Rare: 5 } },
          { id: "party-slot-2", weight: 30, rarities: { Common: 80, Uncommon: 15, Rare: 5 } },
        ],
      },
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.releaseSets.find(({ id }) => id === "party-slot-2").runtimeState, "active");
  assert.deepEqual(saved.body.pack.current.sets.map(({ id, percent }) => [id, percent]), [
    ["party-leaders", 70],
    ["party-slot-2", 30],
  ]);
  assert.equal(saved.body.pack.sets.find(({ id }) => id === "party-slot-2").rarities.Common, 80);
  const cardId = boot.body.catalog.cards.find(({ idleEligible }) => idleEligible).id;
  const unlocked = await api(running.base, "/api/debug/unlock-card", {
    token,
    studio: "ops-test-secret",
    method: "POST",
    body: { cardId },
  });
  assert.equal(unlocked.status, 200);
  assert.equal(unlocked.body.inventory[cardId], 1);
});

test("quiz routes stay closed unless explicitly enabled", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-quiz-off-"));
  const clock = { value: Date.parse("2026-09-15T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const token = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const quiz = await api(running.base, "/api/quiz", { token });
  const state = await api(running.base, "/api/state", { token });
  assert.equal(quiz.status, 404);
  assert.equal(quiz.body.error, "QUIZ_DISABLED");
  assert.equal(state.body.quizAvailable, false);
});

test("owned-card quiz grants one extra pack per Jerusalem day", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-quiz-test-"));
  const clock = { value: Date.parse("2026-09-15T12:00:00.000Z") };
  const running = await start(dataDir, clock, { quizEnabled: true });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const token = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const empty = await api(running.base, "/api/quiz", { token });
  assert.equal(empty.body.available, false);
  const cardId = (await api(running.base, "/api/catalog")).body.cards.find(({ idleEligible }) => idleEligible).id;
  await api(running.base, "/api/debug/unlock-card", { token, method: "POST", body: { cardId } });
  const quiz = await api(running.base, "/api/quiz", { token });
  assert.equal(quiz.status, 200);
  assert.equal(quiz.body.available, true);
  assert.equal(quiz.body.questions.length, 2);
  assert.equal(quiz.body.source, "owned-card");
  assert.match(quiz.body.questions[0].prompt, /מקום|עוסק/);
  assert.equal(quiz.body.questions[1].prompt, "באיזו רשימה?");
  const stored = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  const answers = stored.sessions[token].currentQuiz.answers;
  const wrong = await api(running.base, "/api/quiz/answer", {
    token,
    method: "POST",
    body: { quizId: quiz.body.quizId, answers: { role: "לא", list: "לא" } },
  });
  assert.equal(wrong.status, 200);
  assert.equal(wrong.body.correct, false);
  const retry = await api(running.base, "/api/quiz", { token });
  const storedRetry = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  const win = await api(running.base, "/api/quiz/answer", {
    token,
    method: "POST",
    body: { quizId: retry.body.quizId, answers: storedRetry.sessions[token].currentQuiz.answers },
  });
  assert.equal(win.status, 201);
  assert.equal(win.body.correct, true);
  assert.equal(win.body.cards.length, IDLE_PACK_SIZE);
  assert.equal(win.body.state.quizWonToday, true);
  const quizIds = win.body.cards.map(({ instanceId }) => instanceId);
  const quizCardId = win.body.cards[0].cardId;
  const quizCopies = win.body.cards.filter((item) => item.cardId === quizCardId).length;
  const quizCopiesBeforeSeen = quizCardId === cardId ? 1 : 0;
  assert.equal(win.body.state.inventory[quizCardId] ?? 0, quizCopiesBeforeSeen);
  assert.equal(win.body.state.unseenCount, IDLE_PACK_SIZE);
  const quizSeen = await api(running.base, "/api/idle/seen", {
    token,
    method: "POST",
    body: { instanceIds: quizIds },
  });
  assert.equal(quizSeen.body.inventory[quizCardId], quizCopiesBeforeSeen + quizCopies);
  assert.equal(quizSeen.body.unseenCount, 0);
  const again = await api(running.base, "/api/quiz", { token });
  assert.equal(again.body.available, false);
  assert.equal(again.body.wonToday, true);
  assert.ok(answers.role && answers.list);
});

test("postgres store keeps a session after a second process boots", async (t) => {
  const databaseUrl = process.env.KALPI_TEST_DATABASE_URL
    || "postgresql://kalpi:change-me@127.0.0.1:5432/kalpi_test";
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2000 });
  try {
    await pool.query("SELECT 1");
  } catch (error) {
    await pool.end().catch(() => {});
    if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(error.code)) {
      t.skip("Postgres is not available");
      return;
    }
    throw error;
  }
  try {
    await pool.query(`
      DROP TABLE IF EXISTS
        kalpi_studio_config,
        kalpi_idempotency,
        kalpi_reports,
        kalpi_events,
        kalpi_trades,
        kalpi_packs,
        kalpi_instances,
        kalpi_inventory,
        kalpi_factions,
        kalpi_sessions,
        kalpi_runtime_state,
        kalpi_schema_migrations
      CASCADE
    `);
  } finally {
    await pool.end();
  }
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-pg-test-"));
  const clock = { value: Date.parse("2026-09-15T12:00:00.000Z") };
  const first = await start(dataDir, clock, { databaseUrl });
  const created = await api(first.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  const health = await api(first.base, "/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.backend, "postgres");
  const idleCards = (await api(first.base, "/api/catalog")).body.cards.filter(({ idleEligible }) => idleEligible);
  const cardId = idleCards[0].id;
  const secondCardId = idleCards[1].id;
  const secondCreated = await api(first.base, "/api/session", { method: "POST" });
  const secondToken = secondCreated.body.token;
  const [firstUnlock, secondUnlock] = await Promise.all([
    api(first.base, "/api/debug/unlock-card", { token, method: "POST", body: { cardId } }),
    api(first.base, "/api/debug/unlock-card", { token: secondToken, method: "POST", body: { cardId: secondCardId } }),
  ]);
  assert.equal(firstUnlock.status, 200);
  assert.equal(secondUnlock.status, 200);
  const recorded = await api(first.base, "/api/events", {
    token,
    method: "POST",
    body: { type: "source_opened", cardId },
  });
  assert.equal(recorded.status, 201);
  const bulkSessions = await Promise.all(
    Array.from({ length: 12 }, () => api(first.base, "/api/session", { method: "POST" })),
  );
  const bulkPulls = await Promise.all(
    bulkSessions.map(({ body }) => api(first.base, "/api/idle/settle", {
      token: body.token,
      method: "POST",
    })),
  );
  assert.deepEqual(bulkPulls.map(({ status }) => status), Array(12).fill(200));
  assert.equal(bulkPulls.reduce((total, { body }) => total + body.newlySettledCount, 0), 12 * IDLE_STARTER_READY);
  await first.close();
  const second = await start(dataDir, clock, { databaseUrl });
  t.after(async () => {
    await second.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const state = await api(second.base, "/api/state", { token });
  assert.equal(state.status, 200);
  assert.ok(state.body.displayName);
  assert.equal(state.body.inventory[cardId], 1);
  assert.equal(state.body.achievements.find(({ id }) => id === "source-check").earned, true);
  assert.equal(state.body.quizAvailable, false);
  const restoredSecond = await api(second.base, "/api/state", { token: secondToken });
  assert.equal(restoredSecond.status, 200);
  assert.equal(restoredSecond.body.inventory[secondCardId], 1);
});

function withPackWeights(studio, weights) {
  studio.gameConfig.pack.sets = studio.gameConfig.pack.sets.map((set) => ({
    ...set,
    weight: Object.hasOwn(weights, set.id) ? weights[set.id] : 0,
  }));
  return studio;
}

test("numbered stamps are idle-only set-5 holos by list slot and streaks count Jerusalem days", async (t) => {
  const clock = { value: Date.parse("2026-09-21T10:00:00+03:00") };
  const parkedDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-numbered-parked-"));
  const parkedStudioPath = path.join(parkedDir, "studio-content.json");
  const parkedStudio = JSON.parse(await readFile(path.join(appRoot, "data/studio-content.json"), "utf8"));
  parkedStudio.gameConfig.progression.numberedSets = [];
  withPackWeights(parkedStudio, { "set-5": 30 });
  await writeFile(parkedStudioPath, `${JSON.stringify(parkedStudio, null, 2)}\n`);
  const parked = await start(parkedDir, clock, { studioContentPath: parkedStudioPath });
  t.after(async () => {
    await parked.close();
    await rm(parkedDir, { recursive: true, force: true });
  });
  const parkedSession = await api(parked.base, "/api/session", { method: "POST" });
  const parkedIdle = await api(parked.base, "/api/idle/settle", {
    token: parkedSession.body.token,
    method: "POST",
  });
  assert.equal(parkedIdle.status, 200);
  assert.equal(parkedIdle.body.cards?.[0]?.numberedIndex, undefined);
  assert.equal((parkedIdle.body.state.numberedCopies || []).length, 0);

  const defaultDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-numbered-default-"));
  const defaultStudioPath = path.join(defaultDir, "studio-content.json");
  const defaultStudio = JSON.parse(await readFile(path.join(appRoot, "data/studio-content.json"), "utf8"));
  defaultStudio.gameConfig.progression.numberedSets = ["set-5"];
  defaultStudio.gameConfig.progression.numberedEvery = 30;
  withPackWeights(defaultStudio, { "set-5": 30 });
  await writeFile(defaultStudioPath, `${JSON.stringify(defaultStudio, null, 2)}\n`);
  const defaults = await start(defaultDir, clock, { studioContentPath: defaultStudioPath });
  t.after(async () => {
    await defaults.close();
    await rm(defaultDir, { recursive: true, force: true });
  });
  const defaultSession = await api(defaults.base, "/api/session", { method: "POST" });
  const defaultIdle = await api(defaults.base, "/api/idle/settle", {
    token: defaultSession.body.token,
    method: "POST",
  });
  assert.equal(defaultIdle.status, 200);
  assert.equal(defaultIdle.body.cards?.[0]?.numberedIndex, undefined);
  assert.equal((defaultIdle.body.state.numberedCopies || []).length, 0);

  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-numbered-"));
  const studioContentPath = path.join(dataDir, "studio-content.json");
  const studio = JSON.parse(await readFile(path.join(appRoot, "data/studio-content.json"), "utf8"));
  studio.gameConfig.progression.numberedSets = ["set-5"];
  studio.gameConfig.progression.numberedEvery = 1;
  withPackWeights(studio, { "set-5": 30 });
  await writeFile(studioContentPath, `${JSON.stringify(studio, null, 2)}\n`);
  const running = await start(dataDir, clock, { studioContentPath });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const first = await api(running.base, "/api/session", { method: "POST" });
  const second = await api(running.base, "/api/session", { method: "POST" });
  const debuggerSession = await api(running.base, "/api/session", { method: "POST" });
  const debugCard = "SET5-01";
  const unlocked = await api(running.base, "/api/debug/unlock-card", {
    token: debuggerSession.body.token,
    method: "POST",
    body: { cardId: debugCard },
  });
  assert.equal(unlocked.status, 200);
  const debugCopy = unlocked.body.instances.find((item) => item.cardId === debugCard);
  assert.notEqual(debugCopy.finish, "Holo");
  assert.equal(debugCopy.numberedIndex, undefined);
  assert.equal(unlocked.body.numberedCopies.length, 0);

  const stamped = await api(running.base, "/api/idle/settle", {
    token: first.body.token,
    method: "POST",
  });
  assert.equal(stamped.status, 200);
  const copy = stamped.body.cards.find((item) => item.acquiredBy === "idle") || stamped.body.cards[0];
  assert.match(copy.cardId, /^SET5-/);
  assert.equal(copy.finish, "Holo");
  assert.ok(copy.numberedOf >= 1);
  const firstPool = Array.from({ length: copy.numberedOf }, (_, index) => index + 1);
  const firstAt = Math.min(firstPool.length - 1, Math.floor(0.99 * firstPool.length));
  assert.equal(copy.numberedIndex, firstPool[firstAt]);
  // A waiting (warehouse) numbered copy is not held yet; it shows once opened.
  assert.equal(stamped.body.state.numberedCopies.length, 0);

  const late = await api(running.base, "/api/idle/settle", {
    token: second.body.token,
    method: "POST",
  });
  const lateCopy = late.body.cards.find((item) => item.acquiredBy === "idle") || late.body.cards[0];
  assert.equal(lateCopy.cardId, copy.cardId);
  if (copy.numberedOf === 1) {
    assert.notEqual(lateCopy.finish, "Holo");
    assert.equal(lateCopy.numberedIndex, undefined);
    assert.equal((late.body.state.numberedCopies || []).length, 0);
  } else {
    assert.equal(lateCopy.finish, "Holo");
    const rest = firstPool.filter((_, index) => index !== firstAt);
    const secondAt = Math.min(rest.length - 1, Math.floor(0.99 * rest.length));
    assert.equal(lateCopy.numberedIndex, rest[secondAt]);
    assert.equal(lateCopy.numberedOf, copy.numberedOf);
  }

  const leadersDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-numbered-leaders-"));
  const leadersStudioPath = path.join(leadersDir, "studio-content.json");
  const leadersStudio = JSON.parse(await readFile(path.join(appRoot, "data/studio-content.json"), "utf8"));
  leadersStudio.gameConfig.progression.numberedSets = ["set-5"];
  leadersStudio.gameConfig.progression.numberedEvery = 1;
  withPackWeights(leadersStudio, { "party-leaders": 10 });
  await writeFile(leadersStudioPath, `${JSON.stringify(leadersStudio, null, 2)}\n`);
  const leaders = await start(leadersDir, clock, { studioContentPath: leadersStudioPath });
  t.after(async () => {
    await leaders.close();
    await rm(leadersDir, { recursive: true, force: true });
  });
  const leaderSession = await api(leaders.base, "/api/session", { method: "POST" });
  const leaderIdle = await api(leaders.base, "/api/idle/settle", {
    token: leaderSession.body.token,
    method: "POST",
  });
  const leaderCopy = leaderIdle.body.cards.find((item) => item.acquiredBy === "idle") || leaderIdle.body.cards[0];
  assert.ok(!String(leaderCopy.cardId).startsWith("SET5-"));
  assert.equal(leaderCopy.numberedIndex, undefined);

  async function openSettled(token) {
    const settled = await api(running.base, "/api/idle/settle", { token, method: "POST" });
    const ids = [...(settled.body.cards || []), ...(settled.body.queue || [])]
      .map((card) => card.instanceId)
      .filter(Boolean);
    return api(running.base, "/api/idle/seen", {
      token,
      method: "POST",
      body: { instanceIds: ids },
    });
  }
  const visit = await api(running.base, "/api/state", { token: first.body.token });
  assert.equal(visit.body.loginStreak, 0);
  const dayOne = await openSettled(first.body.token);
  assert.equal(dayOne.body.loginStreak, 1);
  assert.ok(dayOne.body.numberedCopies.some((item) => item.instanceId === copy.instanceId), "opened numbered copy is held");
  clock.value = Date.parse("2026-09-22T10:00:00+03:00");
  const dayTwo = await openSettled(first.body.token);
  assert.equal(dayTwo.body.loginStreak, 2);
  clock.value = Date.parse("2026-09-23T10:00:00+03:00");
  const dayThree = await openSettled(first.body.token);
  assert.equal(dayThree.body.loginStreak, 3);
  clock.value = Date.parse("2026-09-25T10:00:00+03:00");
  const reset = await openSettled(first.body.token);
  assert.equal(reset.body.loginStreak, 1);
});

test("studio publishes rank names, unlocks, bonus flag, and numbered sets", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-studio-progression-"));
  const studioContentPath = path.join(dataDir, "studio-content.json");
  await copyFile(path.join(appRoot, "data/studio-content.json"), studioContentPath);
  const running = await start(dataDir, { value: Date.parse("2026-09-21T12:00:00.000Z") }, {
    studioContentPath,
  });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const created = await api(running.base, "/api/session", { method: "POST" });
  const saved = await api(running.base, "/api/studio/config", {
    token: created.body.token,
    method: "POST",
    body: {
      progression: {
        rankNames: ["אזרח סקרן", "קורא כותרות", "ראש הממשלה"],
        grantLevelReward: false,
        numberedSets: ["party-leaders"],
        thresholdExponent: 1.2,
      },
      avatars: [{ id: "grown-man", unlockLevel: 2 }],
    },
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.progression.rankNames.slice(0, 3), ["אזרח סקרן", "קורא כותרות", "ראש הממשלה"]);
  assert.equal(saved.body.progression.grantLevelReward, false);
  assert.deepEqual(saved.body.progression.numberedSets, ["party-leaders"]);
  assert.equal(saved.body.avatars.find(({ id }) => id === "grown-man").unlockLevel, 2);
});

test("studio debug pull is editor-gated, rarity-filtered, and writes nothing", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-debug-pull-test-"));
  const clock = { value: Date.parse("2026-09-25T12:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false, studioSecret: "debug-pull-secret" });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const created = await api(running.base, "/api/session", { method: "POST" });
  const token = created.body.token;
  await api(running.base, "/api/idle/settle", { token, method: "POST" });
  const catalog = await api(running.base, "/api/catalog");
  const byId = new Map(catalog.body.cards.map((card) => [card.id, card]));
  const snapshot = async () => {
    const files = (await readdir(dataDir)).sort();
    return Promise.all(files.map(async (name) => [name, await readFile(path.join(dataDir, name), "utf8")]));
  };
  const stateBefore = await api(running.base, "/api/state", { token });
  const filesBefore = await snapshot();

  const anonymous = await api(running.base, "/api/studio/debug-pull", { method: "POST", body: { rarity: 1 } });
  assert.equal(anonymous.status, 404);
  const wrong = await api(running.base, "/api/studio/debug-pull", { method: "POST", body: { rarity: 1 }, studio: "nope", token });
  assert.equal(wrong.status, 404);
  const invalid = await api(running.base, "/api/studio/debug-pull", { method: "POST", body: { rarity: 7 }, studio: "debug-pull-secret" });
  assert.equal(invalid.status, 400);

  const tiers = { 1: "Common", 2: "Uncommon", 3: "Rare" };
  for (const rarity of [1, 2, 3, 4]) {
    const pulled = await api(running.base, "/api/studio/debug-pull", {
      method: "POST",
      body: { rarity },
      studio: "debug-pull-secret",
      token,
    });
    assert.equal(pulled.status, 200, `rarity ${rarity}`);
    assert.equal(pulled.body.mode, "studio-debug");
    assert.equal(pulled.body.debug, true);
    assert.equal(pulled.body.rarity, rarity);
    assert.equal(pulled.body.cards.length, 1);
    const [instance] = pulled.body.cards;
    const card = byId.get(instance.cardId);
    assert.ok(card, "server picked a catalog card");
    assert.notEqual(card.eventOnly, true, "never an event-only card");
    assert.equal(instance.acquiredBy, "studio-debug");
    assert.match(instance.instanceId, /^studio-debug-/);
    if (rarity === 4) {
      assert.equal(instance.finish, "Holo");
      assert.equal(instance.numberedIndex, 1);
      assert.ok(instance.numberedOf > 0);
      assert.equal(card.releaseSetId, "set-5");
    } else {
      assert.equal(instance.finish, tiers[rarity]);
      assert.ok(card.rarity.startsWith(tiers[rarity]));
      assert.equal(instance.numberedIndex, undefined);
    }
  }
  const anyRarity = await api(running.base, "/api/studio/debug-pull", { method: "POST", body: {}, studio: "debug-pull-secret" });
  assert.equal(anyRarity.status, 200, "works without a player session");
  assert.equal(anyRarity.body.rarity, null);

  assert.deepEqual(await snapshot(), filesBefore, "no store file changed");
  const stateAfter = await api(running.base, "/api/state", { token });
  assert.deepEqual(stateAfter.body, stateBefore.body, "player state untouched");
  assert.ok(!stateAfter.body.instances?.some(({ acquiredBy }) => acquiredBy === "studio-debug"));
});

test("every state payload carries a monotonic revision and the seen ack returns credited progress", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-revision-"));
  const clock = { value: Date.parse("2026-09-10T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const { body: { token } } = await api(running.base, "/api/session", { method: "POST" });
  const settled = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  const read = await api(running.base, "/api/state", { token });
  assert.equal(typeof settled.body.state.revision, "number");
  assert.equal(read.body.revision, settled.body.state.revision, "a read returns the revision of the last write");
  const before = read.body.progression.unique;
  const seen = await api(running.base, "/api/idle/seen", {
    token,
    method: "POST",
    body: { instanceIds: [settled.body.cards[0].instanceId] },
  });
  assert.ok(seen.body.revision > settled.body.state.revision, "the seen ack is newer than the settle before it");
  assert.equal(seen.body.progression.unique, before + 1, "the ack itself carries the credited progress");
  assert.equal(seen.body.unseenCount, settled.body.state.unseenCount - 1);
  const home = await api(running.base, "/api/home", { token });
  assert.ok(home.body.state.revision >= seen.body.revision);
  assert.equal(home.body.state.visitStreak, 1);
  const homeAgain = await api(running.base, "/api/home", { token });
  assert.equal(homeAgain.body.state.revision, home.body.state.revision, "same-day home does not write again");
});

test("opening one card from a full warehouse resumes the clock instead of granting the slot missed while full", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-cap-resume-"));
  const clock = { value: Date.parse("2026-09-10T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const { body: { token } } = await api(running.base, "/api/session", { method: "POST" });
  await api(running.base, "/api/idle/settle", { token, method: "POST" });
  clock.value += IDLE_BACKLOG_CAP * IDLE_INTERVAL_MS;
  const full = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(full.body.state.unseenCount, IDLE_BACKLOG_CAP);
  // No settle runs while full (the client already has 8 cached); the next slot passes 2h56m ago.
  clock.value = Date.parse(full.body.state.nextIdleAt) + (2 * 60 + 56) * 60_000;
  const opened = await api(running.base, "/api/idle/seen", {
    token,
    method: "POST",
    body: { instanceIds: [full.body.cards[0].instanceId] },
  });
  assert.equal(opened.body.unseenCount, IDLE_BACKLOG_CAP - 1);
  assert.equal(Date.parse(opened.body.nextIdleAt), clock.value + IDLE_INTERVAL_MS);
  const after = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(after.body.newlySettledCount, 0, "no instant payout: 8 -> 7 stays 7");
  assert.equal(after.body.state.unseenCount, IDLE_BACKLOG_CAP - 1);
  clock.value += IDLE_INTERVAL_MS;
  const later = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(later.body.newlySettledCount, IDLE_PACK_SIZE, "collection resumes one interval after the open");
  // Below the cap nothing changes: a due slot is still granted as before.
  const again = await api(running.base, "/api/idle/seen", {
    token,
    method: "POST",
    body: { instanceIds: later.body.cards.slice(0, 2 * IDLE_PACK_SIZE).map(({ instanceId }) => instanceId) },
  });
  clock.value = Date.parse(again.body.nextIdleAt) + 60_000;
  const due = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(due.body.newlySettledCount, IDLE_PACK_SIZE);
});

test("daily race scores today's party cards on the day they are opened, not when collected", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-daily-race-"));
  const clock = { value: Date.parse("2026-09-26T20:00:00+03:00") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const catalog = await api(running.base, "/api/catalog");
  const setOf = new Map(catalog.body.cards.map(({ id, set }) => [id, set]));
  const { body: { token } } = await api(running.base, "/api/session", { method: "POST" });
  assert.equal((await api(running.base, "/api/faction", { token, method: "POST", body: { factionId: "LIK" } })).status, 200);
  await api(running.base, "/api/idle/settle", { token, method: "POST" }); // starters collected yesterday 20:00
  clock.value = Date.parse("2026-09-27T09:00:00+03:00");
  const settled = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  const unopened = await api(running.base, "/api/leaderboards", { token });
  const { targetPartyId, day } = unopened.body.dailyChallenge;
  assert.equal(day, "2026-09-27");
  assert.equal(targetPartyId, "LIK");
  assert.equal(unopened.body.dailyChallenge.leaders.find(({ current }) => current).cards, 0, "collected but unopened cards do not score");
  await api(running.base, "/api/idle/seen", { token, method: "POST", body: { instanceIds: settled.body.cards.map(({ instanceId }) => instanceId) } });
  const opened = await api(running.base, "/api/leaderboards", { token });
  const expected = settled.body.cards.filter(({ cardId }) => setOf.get(cardId) === targetPartyId).length;
  assert.equal(opened.body.dailyChallenge.leaders.find(({ current }) => current).cards, expected);
  // The race and boards use the live catalog (set-5 "Moments" included), same as the player's state.
  const state = await api(running.base, "/api/state", { token });
  assert.equal(opened.body.collectors.find(({ current }) => current).stars, state.body.starCount);
  clock.value = Date.parse("2026-09-28T00:05:00+03:00");
  const tomorrow = await api(running.base, "/api/leaderboards", { token });
  assert.equal(tomorrow.body.dailyChallenge.leaders.find(({ current }) => current).cards, 0, "the race resets at Jerusalem midnight");
  assert.equal(tomorrow.body.dailyChallenge.targetPartyId, "LIK");
});

test("Studio-set cards (set-5) count in league stars and the owned-card quiz, not only cards.json", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-full-catalog-"));
  const clock = { value: Date.parse("2026-09-15T12:00:00.000Z") };
  const running = await start(dataDir, clock, { quizEnabled: true });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const partyOnly = JSON.parse(await readFile(path.join(appRoot, "data/cards.json"), "utf8"));
  const partyOnlyCards = Array.isArray(partyOnly) ? partyOnly : partyOnly.cards;
  const catalog = (await api(running.base, "/api/catalog")).body.cards;
  const studioRare = catalog.find((card) => card.releaseSetId === "set-5" && card.rarity.startsWith("Rare"));
  assert.ok(studioRare, "catalog serves a set-5 Rare");
  assert.equal(partyOnlyCards.some((card) => card.id === studioRare.id), false, "the fixture card is outside cards.json");

  const token = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  await api(running.base, "/api/debug/unlock-card", { token, method: "POST", body: { cardId: studioRare.id } });

  const quiz = await api(running.base, "/api/quiz", { token });
  assert.equal(quiz.body.available, true, "a player owning only a set-5 card gets a quiz");
  assert.equal(quiz.body.cardId, studioRare.id);
  const stored = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  assert.equal(stored.sessions[token].currentQuiz.answers.list, studioRare.setNameHe);

  const created = await api(running.base, "/api/leagues", { token, method: "POST", body: { name: "ליגת רגעים" } });
  assert.equal(created.status, 201);
  const member = created.body.league.members.find((entry) => entry.current) || created.body.league.members[0];
  assert.equal(member.ownedUnique, 1);
  assert.equal(member.stars, 3, "a set-5 Rare is worth 3 league stars, like everywhere else");
});

test("one league per player: second create/join is rejected, leave frees the player, host passes on", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-one-league-"));
  const clock = { value: Date.parse("2026-09-26T12:00:00.000Z") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const session = async () => (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const host = await session();
  const friend = await session();
  const other = await session();
  const room = (await api(running.base, "/api/leagues", { token: host, method: "POST", body: { name: "ליגה א" } })).body.league;
  const otherRoom = (await api(running.base, "/api/leagues", { token: other, method: "POST", body: { name: "ליגה ב" } })).body.league;

  const secondCreate = await api(running.base, "/api/leagues", { token: host, method: "POST", body: { name: "עוד ליגה" } });
  assert.equal(secondCreate.status, 409);
  assert.equal(secondCreate.body.error, "ALREADY_IN_LEAGUE");
  assert.match(secondCreate.body.message, /רק בליגה אחת/);

  assert.equal((await api(running.base, "/api/leagues/join", { token: friend, method: "POST", body: { code: room.code } })).status, 200);
  const rejoinSame = await api(running.base, "/api/leagues/join", { token: friend, method: "POST", body: { code: room.code } });
  assert.equal(rejoinSame.status, 200, "joining your own league again is a no-op, not an error");
  const secondJoin = await api(running.base, "/api/leagues/join", { token: friend, method: "POST", body: { code: otherRoom.code } });
  assert.equal(secondJoin.status, 409);
  assert.equal(secondJoin.body.error, "ALREADY_IN_LEAGUE");
  assert.equal((await api(running.base, `/api/leagues/${otherRoom.code}`, { token: friend })).status, 404, "the rejected join added nothing");

  // The host leaves: the oldest remaining member (the friend) becomes host; the host is free again.
  const hostLeft = await api(running.base, "/api/leagues/leave", { token: host, method: "POST", body: { code: room.code } });
  assert.equal(hostLeft.status, 200);
  assert.deepEqual(hostLeft.body.leagues, []);
  assert.deepEqual((await api(running.base, "/api/leagues", { token: host })).body.leagues, []);
  let stored = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  assert.equal(stored.leagues[room.code].ownerToken, friend);
  assert.deepEqual(stored.leagues[room.code].memberTokens, [friend]);
  const friendView = (await api(running.base, "/api/leagues", { token: friend })).body.leagues;
  assert.equal(friendView.length, 1);
  assert.equal(friendView[0].memberCount, 1);
  assert.equal((await api(running.base, "/api/leagues/leave", { token: host, method: "POST", body: { code: room.code } })).status, 404, "leaving twice is NOT_IN_LEAGUE");
  assert.equal((await api(running.base, "/api/leagues/join", { token: host, method: "POST", body: { code: otherRoom.code } })).status, 200, "after leaving, joining another league works");

  // The last member leaves: the empty league is deleted.
  assert.equal((await api(running.base, "/api/leagues/leave", { token: friend, method: "POST", body: { code: room.code } })).status, 200);
  stored = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  assert.equal(stored.leagues[room.code], undefined);
  assert.equal((await api(running.base, "/api/leagues/join", { token: other, method: "POST", body: { code: room.code } })).status, 404);
});

test("legacy players in several leagues see the most recent one and can leave down to none", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-legacy-leagues-"));
  const clock = { value: Date.parse("2026-09-26T12:00:00.000Z") };
  let running = await start(dataDir, clock);
  const token = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const older = (await api(running.base, "/api/leagues", { token, method: "POST", body: { name: "ישנה" } })).body.league;
  await running.close();
  // Before the one-league rule a player could hold several rooms: plant a newer second one.
  const stored = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  stored.leagues.NEWER2 = { ...stored.leagues[older.code], code: "NEWER2", name: "חדשה", createdAt: "2026-09-26T13:00:00.000Z" };
  await writeFile(path.join(dataDir, "state.json"), JSON.stringify(stored));
  running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const listed = (await api(running.base, "/api/leagues", { token })).body.leagues;
  assert.deepEqual(listed.map(({ code }) => code), ["NEWER2"], "one room: the most recent");
  assert.equal((await api(running.base, `/api/leagues/${older.code}`, { token })).status, 200, "the older room still opens by code");
  const firstLeave = await api(running.base, "/api/leagues/leave", { token, method: "POST", body: { code: "NEWER2" } });
  assert.deepEqual(firstLeave.body.leagues.map(({ code }) => code), [older.code], "leaving reveals the next one");
  const secondLeave = await api(running.base, "/api/leagues/leave", { token, method: "POST", body: { code: older.code } });
  assert.deepEqual(secondLeave.body.leagues, []);
  assert.equal((await api(running.base, "/api/leagues", { token, method: "POST", body: { name: "נקייה" } })).status, 201);
});

test("daily race hides players on 0 except the requesting player", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-race-zeros-"));
  const clock = { value: Date.parse("2026-09-26T20:00:00+03:00") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const catalog = (await api(running.base, "/api/catalog")).body.cards;
  const session = async () => (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const scorer = await session();
  const idle = await session();
  const viewer = await session();
  const choose = (token) => api(running.base, "/api/faction", { token, method: "POST", body: { factionId: "LIK" } });
  assert.equal((await choose(scorer)).status, 200);
  assert.equal((await choose(idle)).status, 200);
  assert.equal((await choose(viewer)).status, 200);
  const { targetPartyId } = (await api(running.base, "/api/leaderboards", { token: scorer })).body.dailyChallenge;
  assert.equal(targetPartyId, "LIK");
  // Give the scorer one opened, race-eligible card of today's party (not a debug grant).
  const stored = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  assert.ok(stored.sessions[scorer], "sessions persist to state.json");
  await running.close();
  const card = catalog.find(({ set }) => set === targetPartyId);
  stored.sessions[scorer].instances.push({ instanceId: "race-1", cardId: card.id, acquiredBy: "idle", pulledAt: new Date(clock.value).toISOString(), seenAt: new Date(clock.value).toISOString() });
  stored.sessions[scorer].inventory[card.id] = (stored.sessions[scorer].inventory[card.id] || 0) + 1;
  await writeFile(path.join(dataDir, "state.json"), JSON.stringify(stored));
  const again = await start(dataDir, clock);
  t.after(() => again.close());

  const forViewer = (await api(again.base, "/api/leaderboards", { token: viewer })).body.dailyChallenge.leaders;
  assert.ok(forViewer.some((entry) => !entry.current && entry.cards === 1), "the scorer shows");
  assert.deepEqual(forViewer.filter((entry) => !entry.current && entry.cards === 0), [], "other players on 0 are hidden");
  const self = forViewer.find(({ current }) => current);
  assert.equal(self?.cards, 0, "the requesting player always sees their own row, even at 0");
  assert.equal(forViewer.length, 2);
  const community = (await api(again.base, "/api/community", { token: idle })).body.leaderboards.dailyChallenge.leaders;
  assert.deepEqual(community.filter((entry) => !entry.current && entry.cards === 0), [], "/api/community hides zeros too");
  assert.equal(community.filter(({ current }) => current).length, 1);
  const guest = (await api(again.base, "/api/leaderboards")).body.dailyChallenge;
  assert.equal(guest.targetPartyId, null);
  assert.deepEqual(guest.leaders, [], "no session has no saved party, so there is no board");
});

test("daily race board targets the saved faction and a player with no faction does not get another party", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-race-faction-"));
  const clock = { value: Date.parse("2026-09-26T12:00:00+03:00") };
  const running = await start(dataDir, clock);
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const session = async () => (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const lik = await session();
  const ysr = await session();
  const none = await session();
  assert.equal((await api(running.base, "/api/faction", { token: lik, method: "POST", body: { factionId: "LIK" } })).body.factionId, "LIK");
  assert.equal((await api(running.base, "/api/faction", { token: ysr, method: "POST", body: { factionId: "YSR" } })).body.factionId, "YSR");
  const likBoard = (await api(running.base, "/api/leaderboards", { token: lik })).body.dailyChallenge;
  const ysrBoard = (await api(running.base, "/api/leaderboards", { token: ysr })).body.dailyChallenge;
  const noneBoard = (await api(running.base, "/api/leaderboards", { token: none })).body.dailyChallenge;
  assert.equal(likBoard.day, ysrBoard.day);
  assert.equal(likBoard.targetPartyId, "LIK");
  assert.equal(ysrBoard.targetPartyId, "YSR");
  assert.notEqual(likBoard.targetPartyId, ysrBoard.targetPartyId);
  assert.match(likBoard.targetPartyNameHe, /[א-ת]/);
  assert.equal(noneBoard.targetPartyId, null);
  assert.equal(noneBoard.targetPartyNameHe, null);
  assert.deepEqual(noneBoard.leaders, []);
  const community = (await api(running.base, "/api/community", { token: lik })).body.leaderboards.dailyChallenge;
  assert.equal(community.targetPartyId, "LIK");
  assert.ok(Array.isArray(community.leaders));
});

test("opening a card at the full warehouse restarts the timer at exactly one interval from the open", async (t) => {
  const HOUR = 60 * 60 * 1000;
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-full-restart-"));
  const clock = { value: Date.parse("2026-09-26T06:00:00.000Z") };
  const running = await start(dataDir, clock, { quizEnabled: true });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const token = (await api(running.base, "/api/session", { method: "POST" })).body.token;
  const open = (instanceIds) => api(running.base, "/api/idle/seen", { token, method: "POST", body: { instanceIds } });
  const settle = () => api(running.base, "/api/idle/settle", { token, method: "POST" });

  // Starters, then fill to the cap on the normal 3h schedule (the 8th pack lands exactly on time).
  const starters = await settle();
  assert.equal(starters.body.cards.length, IDLE_STARTER_READY);
  await open(starters.body.cards.map(({ instanceId }) => instanceId));
  clock.value += IDLE_BACKLOG_CAP * IDLE_INTERVAL_MS;
  const full = await settle();
  assert.equal(full.body.state.unseenCount, IDLE_BACKLOG_CAP);
  const filledAt = clock.value;
  assert.ok(Date.parse(full.body.state.nextIdleAt) > filledAt, "the clock kept a future slot while full");

  // Case 1 (Guy's report): 45 minutes after filling, the next slot is still in the future.
  clock.value += 45 * 60 * 1000;
  const openedAt = clock.value;
  const afterOpen = await open([full.body.cards[0].instanceId]);
  assert.equal(afterOpen.body.unseenCount, IDLE_BACKLOG_CAP - 1);
  assert.equal(afterOpen.body.nextIdleAt, new Date(openedAt + IDLE_INTERVAL_MS).toISOString(), "fresh 3h, not 2h15m");
  const prepared = afterOpen.body.preparedPulls.map(({ availableAt }) => Date.parse(availableAt));
  if (prepared.length) assert.equal(prepared[0], openedAt + IDLE_INTERVAL_MS);
  clock.value = openedAt + IDLE_INTERVAL_MS - 1000;
  assert.equal((await settle()).body.newlySettledCount, 0, "no payout before the fresh 3h");
  clock.value = openedAt + IDLE_INTERVAL_MS;
  const refilled = await settle();
  assert.equal(refilled.body.newlySettledCount, IDLE_PACK_SIZE, "the pack lands whole, past the cap");
  const over = IDLE_BACKLOG_CAP - 1 + IDLE_PACK_SIZE;
  assert.equal(refilled.body.state.unseenCount, over);
  await open(refilled.body.cards.slice(0, over - IDLE_BACKLOG_CAP).map(({ instanceId }) => instanceId));

  // Case 2: full for several hours (slot overdue), a settle ran while full, then open.
  clock.value += 5 * HOUR;
  const stillFull = await settle();
  assert.equal(stillFull.body.newlySettledCount, 0);
  clock.value += 17 * 60 * 1000;
  const openedLate = clock.value;
  const lateOpen = await open([stillFull.body.cards[0].instanceId]);
  assert.equal(lateOpen.body.nextIdleAt, new Date(openedLate + IDLE_INTERVAL_MS).toISOString());
  assert.equal((await settle()).body.newlySettledCount, 0, "no instant payout of time accrued while full");

  // Case 3: backlog above the cap (a quiz pack on top of it): back at the cap is still full, one below restarts.
  clock.value += IDLE_INTERVAL_MS;
  const eight = await settle();
  await open(eight.body.cards.slice(0, eight.body.state.unseenCount - IDLE_BACKLOG_CAP).map(({ instanceId }) => instanceId));
  assert.equal((await settle()).body.state.unseenCount, IDLE_BACKLOG_CAP);
  const quiz = await api(running.base, "/api/quiz", { token });
  assert.equal(quiz.body.available, true);
  const stored = JSON.parse(await readFile(path.join(dataDir, "state.json"), "utf8"));
  const win = await api(running.base, "/api/quiz/answer", {
    token,
    method: "POST",
    body: { quizId: quiz.body.quizId, answers: stored.sessions[token].currentQuiz.answers },
  });
  assert.equal(win.status, 201);
  assert.equal(win.body.state.unseenCount, IDLE_BACKLOG_CAP + IDLE_PACK_SIZE);
  const overIds = (await settle()).body.cards.map(({ instanceId }) => instanceId);
  clock.value += 30 * 60 * 1000;
  const toEight = await open(overIds.slice(0, IDLE_PACK_SIZE));
  assert.equal(toEight.body.unseenCount, IDLE_BACKLOG_CAP);
  clock.value += 10 * 60 * 1000;
  const openedBelow = clock.value;
  const toSeven = await open([overIds[IDLE_PACK_SIZE]]);
  assert.equal(toSeven.body.unseenCount, IDLE_BACKLOG_CAP - 1);
  assert.equal(toSeven.body.nextIdleAt, new Date(openedBelow + IDLE_INTERVAL_MS).toISOString());
});

test("bonus day 2026-10-11: set-gift label, one popup re-show, hidden V until claimed, gone after midnight", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-bonus-day-"));
  const clock = { value: Date.parse("2026-10-10T07:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const catalog = await api(running.base, "/api/catalog");
  const setOf = new Map(catalog.body.cards.map((card) => [card.id, card.releaseSetId]));
  assert.ok(catalog.body.cards.some((card) => card.releaseSetId === "set-7" && card.idleEligible), "set 7 is in the pull pool");
  const bonusCell = (state) => state.streakCalendar.days.find((cell) => cell.date === "2026-10-11");

  // Streak player and popup-dismisser both visit the day before.
  const streaker = (await api(running.base, "/api/home")).body.token;
  const dismisser = (await api(running.base, "/api/home")).body.token;
  clock.value = Date.parse("2026-10-11T07:00:00.000Z");

  // 1. First day today: label shows, no auto popup (day-1 rule), V hidden until the gift is taken.
  const fresh = await api(running.base, "/api/home");
  const freshToken = fresh.body.token;
  assert.equal(fresh.body.state.visitStreak, 1);
  assert.equal(fresh.body.state.streakCalendar.showPopup, false);
  assert.deepEqual(bonusCell(fresh.body.state).reward, { kind: "pack", label: "סט חדש", sublabel: "העצמה נשית", setId: "set-7" });
  assert.equal(bonusCell(fresh.body.state).checked, false);
  const freshOpen = await api(running.base, "/api/streak/open", { token: freshToken, method: "POST", body: { date: "2026-10-11" } });
  assert.equal(freshOpen.body.mode, "streak-pack");
  assert.equal(freshOpen.body.cards.length, IDLE_PACK_SIZE);
  assert.ok(freshOpen.body.cards.every(({ cardId }) => setOf.get(cardId) === "set-7"));
  assert.equal(bonusCell(freshOpen.body.state).checked, true);
  assert.equal(bonusCell(freshOpen.body.state).opened, true);
  const freshAgain = await api(running.base, "/api/streak/open", { token: freshToken, method: "POST", body: { date: "2026-10-11" } });
  assert.equal(freshAgain.body.already, true);

  // 2. Already claimed today's streak prize: popup shows, streak prize is not granted twice.
  const streakHome = await api(running.base, "/api/home", { token: streaker });
  assert.equal(streakHome.body.state.visitStreak, 2);
  assert.equal(streakHome.body.state.streakCalendar.showPopup, true);
  const streakOpen = await api(running.base, "/api/streak/open", { token: streaker, method: "POST", body: { day: 2 } });
  assert.equal(streakOpen.body.cards.length, 1);
  assert.equal(streakOpen.body.state.streakCalendar.showPopup, false);
  const streakAgain = await api(running.base, "/api/streak/open", { token: streaker, method: "POST", body: { day: 2 } });
  assert.equal(streakAgain.body.already, true);
  const bonusOpen = await api(running.base, "/api/streak/open", { token: streaker, method: "POST", body: { date: "2026-10-11" } });
  assert.ok(bonusOpen.body.cards.every(({ cardId }) => setOf.get(cardId) === "set-7"));
  const streakState = await api(running.base, "/api/state", { token: streaker });
  const count = (prefix) => (streakState.body.instances || []).filter((item) => item.acquiredBy === prefix).length;
  assert.equal(count("streak-2"), 1);
  assert.equal(count("date-2026-10-11"), IDLE_PACK_SIZE);

  // 3. Dismissed today's popup: one ack hides it for the rest of the day.
  const dismissHome = await api(running.base, "/api/home", { token: dismisser });
  assert.equal(dismissHome.body.state.streakCalendar.showPopup, true);
  const ack = await api(running.base, "/api/streak/ack", { token: dismisser, method: "POST" });
  assert.equal(ack.body.state.streakCalendar.showPopup, false);
  const reload = await api(running.base, "/api/home", { token: dismisser });
  assert.equal(reload.body.state.streakCalendar.showPopup, false);
  assert.equal(bonusCell(reload.body.state).checked, false);

  // After midnight: the gift cannot be opened, the V on 10-11 stays hidden, the popup is back to normal.
  clock.value = Date.parse("2026-10-11T21:30:00.000Z");
  const late = await api(running.base, "/api/streak/open", { token: dismisser, method: "POST", body: { date: "2026-10-11" } });
  assert.equal(late.body.already, true);
  const tomorrow = await api(running.base, "/api/home", { token: dismisser });
  assert.equal(tomorrow.body.state.streakCalendar.today, "2026-10-12");
  assert.equal(tomorrow.body.state.streakCalendar.showPopup, true);
  const dismissState = await api(running.base, "/api/state", { token: dismisser });
  assert.equal((dismissState.body.instances || []).some((item) => item.acquiredBy === "date-2026-10-11"), false);
});

test("new-set day 2026-12-05: a December-only pack, in place of that date's own prize", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-bonus-day-10-"));
  const clock = { value: Date.parse("2026-12-04T07:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const catalog = await api(running.base, "/api/catalog");
  const setOf = new Map(catalog.body.cards.map((card) => [card.id, card.releaseSetId]));
  const token = (await api(running.base, "/api/home")).body.token;
  clock.value = Date.parse("2026-12-05T07:00:00.000Z");
  const home = await api(running.base, "/api/home", { token });
  const cell = home.body.state.streakCalendar.days.find((day) => day.date === "2026-12-05");
  assert.deepEqual(cell.reward, { kind: "pack", label: "סט חדש", sublabel: "דצמבר", setId: "set-10" });
  for (let round = 0; round < 6; round += 1) {
    const opened = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2026-12-05" } });
    if (round === 0) {
      assert.equal(opened.body.cards.length, IDLE_PACK_SIZE);
      assert.ok(opened.body.cards.every(({ cardId }) => setOf.get(cardId) === "set-10"));
      assert.equal(opened.body.state.streakCalendar.days.find((day) => day.date === "2026-12-05").opened, true);
    } else {
      assert.equal(opened.body.already, true, "one December pack per player");
    }
  }
  const state = await api(running.base, "/api/state", { token });
  assert.equal((state.body.instances || []).filter((item) => item.acquiredBy === "date-2026-12-05+bonus").length, IDLE_PACK_SIZE);
});

test("new-set day 2026-12-12: a השבעה-only pack, in place of that date's own prize", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-bonus-day-11-"));
  const clock = { value: Date.parse("2026-12-11T07:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const catalog = await api(running.base, "/api/catalog");
  const setOf = new Map(catalog.body.cards.map((card) => [card.id, card.releaseSetId]));
  const token = (await api(running.base, "/api/home")).body.token;
  clock.value = Date.parse("2026-12-12T07:00:00.000Z");
  const home = await api(running.base, "/api/home", { token });
  const cell = home.body.state.streakCalendar.days.find((day) => day.date === "2026-12-12");
  assert.deepEqual(cell.reward, { kind: "pack", label: "סט חדש", sublabel: "השבעה", setId: "set-11" });
  for (let round = 0; round < 6; round += 1) {
    const opened = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2026-12-12" } });
    if (round === 0) {
      assert.equal(opened.body.cards.length, IDLE_PACK_SIZE);
      assert.ok(opened.body.cards.every(({ cardId }) => setOf.get(cardId) === "set-11"));
      assert.equal(opened.body.state.streakCalendar.days.find((day) => day.date === "2026-12-12").opened, true);
    } else {
      assert.equal(opened.body.already, true, "one השבעה pack per player");
    }
  }
  const state = await api(running.base, "/api/state", { token });
  assert.equal((state.body.instances || []).filter((item) => item.acquiredBy === "date-2026-12-12+bonus").length, IDLE_PACK_SIZE);
});

test("new-set day 2026-12-25: a סוף השנה-only pack, in place of that date's own prize", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-bonus-day-12-"));
  const clock = { value: Date.parse("2026-12-24T07:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const catalog = await api(running.base, "/api/catalog");
  const setOf = new Map(catalog.body.cards.map((card) => [card.id, card.releaseSetId]));
  const token = (await api(running.base, "/api/home")).body.token;
  clock.value = Date.parse("2026-12-25T07:00:00.000Z");
  const home = await api(running.base, "/api/home", { token });
  const cell = home.body.state.streakCalendar.days.find((day) => day.date === "2026-12-25");
  assert.deepEqual(cell.reward, { kind: "pack", label: "סט חדש", sublabel: "סוף השנה", setId: "set-12" });
  for (let round = 0; round < 6; round += 1) {
    const opened = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2026-12-25" } });
    if (round === 0) {
      assert.equal(opened.body.cards.length, IDLE_PACK_SIZE);
      assert.ok(opened.body.cards.every(({ cardId }) => setOf.get(cardId) === "set-12"));
      assert.equal(opened.body.state.streakCalendar.days.find((day) => day.date === "2026-12-25").opened, true);
    } else {
      assert.equal(opened.body.already, true, "one סוף השנה pack per player");
    }
  }
  const state = await api(running.base, "/api/state", { token });
  assert.equal((state.body.instances || []).filter((item) => item.acquiredBy === "date-2026-12-25+bonus").length, IDLE_PACK_SIZE);
});

test("bonus day 2026-10-18: set-gift label, one popup re-show, hidden V until claimed, gone after midnight", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-bonus-day-8-"));
  const clock = { value: Date.parse("2026-10-17T07:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const catalog = await api(running.base, "/api/catalog");
  const setOf = new Map(catalog.body.cards.map((card) => [card.id, card.releaseSetId]));
  assert.ok(catalog.body.cards.some((card) => card.releaseSetId === "set-8" && card.idleEligible), "set 8 is in the pull pool");
  const bonusCell = (state) => state.streakCalendar.days.find((cell) => cell.date === "2026-10-18");

  const streaker = (await api(running.base, "/api/home")).body.token;
  const dismisser = (await api(running.base, "/api/home")).body.token;
  clock.value = Date.parse("2026-10-18T07:00:00.000Z");

  const fresh = await api(running.base, "/api/home");
  const freshToken = fresh.body.token;
  assert.equal(fresh.body.state.visitStreak, 1);
  assert.equal(fresh.body.state.streakCalendar.showPopup, false);
  assert.deepEqual(bonusCell(fresh.body.state).reward, { kind: "pack", label: "סט חדש", sublabel: "צדיקים", setId: "set-8" });
  assert.equal(bonusCell(fresh.body.state).checked, false);
  const freshOpen = await api(running.base, "/api/streak/open", { token: freshToken, method: "POST", body: { date: "2026-10-18" } });
  assert.equal(freshOpen.body.mode, "streak-pack");
  assert.equal(freshOpen.body.cards.length, IDLE_PACK_SIZE);
  assert.ok(freshOpen.body.cards.every(({ cardId }) => setOf.get(cardId) === "set-8"));
  assert.equal(bonusCell(freshOpen.body.state).checked, true);
  assert.equal(bonusCell(freshOpen.body.state).opened, true);
  const freshAgain = await api(running.base, "/api/streak/open", { token: freshToken, method: "POST", body: { date: "2026-10-18" } });
  assert.equal(freshAgain.body.already, true);

  const streakHome = await api(running.base, "/api/home", { token: streaker });
  assert.equal(streakHome.body.state.visitStreak, 2);
  assert.equal(streakHome.body.state.streakCalendar.showPopup, true);
  const streakOpen = await api(running.base, "/api/streak/open", { token: streaker, method: "POST", body: { day: 2 } });
  assert.equal(streakOpen.body.cards.length, 1);
  assert.equal(streakOpen.body.state.streakCalendar.showPopup, false);
  const streakAgain = await api(running.base, "/api/streak/open", { token: streaker, method: "POST", body: { day: 2 } });
  assert.equal(streakAgain.body.already, true);
  const bonusOpen = await api(running.base, "/api/streak/open", { token: streaker, method: "POST", body: { date: "2026-10-18" } });
  assert.ok(bonusOpen.body.cards.every(({ cardId }) => setOf.get(cardId) === "set-8"));
  const streakState = await api(running.base, "/api/state", { token: streaker });
  const count = (prefix) => (streakState.body.instances || []).filter((item) => item.acquiredBy === prefix).length;
  assert.equal(count("streak-2"), 1);
  assert.equal(count("date-2026-10-18"), IDLE_PACK_SIZE);

  const dismissHome = await api(running.base, "/api/home", { token: dismisser });
  assert.equal(dismissHome.body.state.streakCalendar.showPopup, true);
  const ack = await api(running.base, "/api/streak/ack", { token: dismisser, method: "POST" });
  assert.equal(ack.body.state.streakCalendar.showPopup, false);
  const reload = await api(running.base, "/api/home", { token: dismisser });
  assert.equal(reload.body.state.streakCalendar.showPopup, false);
  assert.equal(bonusCell(reload.body.state).checked, false);

  clock.value = Date.parse("2026-10-18T21:30:00.000Z");
  const late = await api(running.base, "/api/streak/open", { token: dismisser, method: "POST", body: { date: "2026-10-18" } });
  assert.equal(late.body.already, true);
  const tomorrow = await api(running.base, "/api/home", { token: dismisser });
  assert.equal(tomorrow.body.state.streakCalendar.today, "2026-10-19");
  assert.equal(tomorrow.body.state.streakCalendar.showPopup, true);
  const dismissState = await api(running.base, "/api/state", { token: dismisser });
  assert.equal((dismissState.body.instances || []).some((item) => item.acquiredBy === "date-2026-10-18"), false);
});

test("streak run after a reset: same run day opens this run's prize, not the old run's", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-run-collision-"));
  const clock = { value: Date.parse("2026-10-06T07:00:00.000Z") };
  let running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const token = (await api(running.base, "/api/home")).body.token;
  clock.value = Date.parse("2026-10-07T07:00:00.000Z");
  await api(running.base, "/api/home", { token });
  const first = await api(running.base, "/api/streak/open", { token, method: "POST", body: { day: 2 } });
  assert.equal(first.body.cards.length, 1);
  // Miss 10-08. Run 2 reaches day 2 on 10-10.
  clock.value = Date.parse("2026-10-09T07:00:00.000Z");
  await api(running.base, "/api/home", { token });
  clock.value = Date.parse("2026-10-10T07:00:00.000Z");
  const home = await api(running.base, "/api/home", { token });
  assert.equal(home.body.state.visitStreak, 2);
  assert.equal(home.body.state.streakCalendar.ladder[0].opened, false, "the old run's opened day-2 prize does not count");
  const opened = await api(running.base, "/api/streak/open", { token, method: "POST", body: { day: 2 } });
  assert.equal(opened.body.already, undefined);
  assert.equal(opened.body.cards.length, 1);
  assert.equal(opened.body.state.streakCalendar.ladder[0].opened, true);
  const again = await api(running.base, "/api/streak/open", { token, method: "POST", body: { day: 2 } });
  assert.equal(again.body.already, true);
  assert.equal(again.body.state.streakCalendar.showPopup, false, "a refused open closes the popup");
  const state = await api(running.base, "/api/state", { token });
  assert.equal((state.body.instances || []).filter((item) => item.acquiredBy === "streak-2").length, 2);
  assert.equal(state.body.streakCalendar.ladder[0].opened, true);

  // A player stuck by the old bug (stamped by slim home, never granted this run) recovers on open.
  const stuck = (await api(running.base, "/api/home")).body.token;
  clock.value = Date.parse("2026-10-11T07:00:00.000Z");
  await api(running.base, "/api/home", { token: stuck });
  await api(running.base, "/api/streak/open", { token: stuck, method: "POST", body: { day: 2 } });
  await running.close();
  const file = path.join(dataDir, "state.json");
  const stored = JSON.parse(await readFile(file, "utf8"));
  const session = stored.sessions[stuck];
  // Reset, then slim-home stamps day 1 and day 2 of a new run with no grant; claims still list 2.
  session.visitDay = "2026-10-13";
  session.visitStreak = 2;
  session.visitDates = [...session.visitDates, "2026-10-12", "2026-10-13"];
  session.visitStreakClaims = [2];
  await writeFile(file, JSON.stringify(stored));
  clock.value = Date.parse("2026-10-13T07:00:00.000Z");
  running = await start(dataDir, clock, { debugEnabled: false });
  const peek = await api(running.base, "/api/state", { token: stuck });
  assert.equal(peek.body.streakCalendar.ladder[0].opened, false);
  const recovered = await api(running.base, "/api/streak/open", { token: stuck, method: "POST", body: { day: 2 } });
  assert.equal(recovered.body.cards?.length, 1, "the stuck player gets this run's prize");
});

test("lifetime future clocks (Dec 2026, mid-2027, 2030): packs draw, calendar rolls & grants, Election promo stays excluded", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-lifetime-future-"));
  const clock = { value: Date.parse("2026-12-15T10:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const homeDec = await api(running.base, "/api/home");
  assert.equal(homeDec.status, 200);
  const token = homeDec.body.token;
  assert.equal(homeDec.body.state.streakCalendar.closed, false);
  assert.equal(homeDec.body.state.streakCalendar.today, "2026-12-15");
  assert.equal(homeDec.body.state.streakCalendar.days.some((cell) => cell.date === "2026-12-15" && cell.current), true);
  const settleDec = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(settleDec.body.state.unseenCount, IDLE_STARTER_READY);
  assert.equal(settleDec.body.cards.length, IDLE_STARTER_READY);
  assert.equal(settleDec.body.cards.some((card) => card.cardId === "PROMO-ELECTION-0629-01"), false);

  // Jump to 2027-06-16 (date 16 has pack prize)
  clock.value = Date.parse("2027-06-16T10:00:00.000Z");
  const home2027 = await api(running.base, "/api/home", { token });
  assert.equal(home2027.body.state.streakCalendar.closed, false);
  assert.equal(home2027.body.state.streakCalendar.today, "2027-06-16");
  const settle2027 = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(settle2027.status, 200);
  assert.equal(settle2027.body.cards.length, IDLE_BACKLOG_CAP);
  assert.equal(settle2027.body.cards.some((card) => card.cardId === "PROMO-ELECTION-0629-01"), false);
  const open2027 = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2027-06-16" } });
  assert.equal(open2027.status, 200);
  assert.equal(open2027.body.cards.length, IDLE_PACK_SIZE);

  // Jump to 2027-10-27: Election Day promo must NEVER repeat in 2027
  clock.value = Date.parse("2027-10-27T10:00:00.000Z");
  const homeOct2027 = await api(running.base, "/api/home", { token });
  const oct27Cell = homeOct2027.body.state.streakCalendar.days.find((cell) => cell.date === "2027-10-27");
  assert.equal(oct27Cell.election, false);
  assert.equal(oct27Cell.reward?.cardId, undefined);
  const openOct27 = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2027-10-27" } });
  assert.equal(openOct27.status, 200);
  assert.notEqual(openOct27.body.cards[0].cardId, "PROMO-ELECTION-0629-01");

  // Jump to 2030-03-10
  clock.value = Date.parse("2030-03-10T10:00:00.000Z");
  const home2030 = await api(running.base, "/api/home", { token });
  assert.equal(home2030.body.state.streakCalendar.closed, false);
  assert.equal(home2030.body.state.streakCalendar.today, "2030-03-10");
  const open2030 = await api(running.base, "/api/streak/open", { token, method: "POST", body: { date: "2030-03-10" } });
  assert.equal(open2030.status, 200);
  assert.equal(open2030.body.cards.length, IDLE_PACK_SIZE);
});

test("open-all sequential per-card /api/idle/seen is idempotent across mid-sequence refresh and credits accurately", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-open-all-seen-"));
  const clock = { value: Date.parse("2026-12-01T08:00:00.000Z") };
  const running = await start(dataDir, clock, { debugEnabled: false });
  t.after(async () => {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const boot = await api(running.base, "/api/home");
  const token = boot.body.token;
  clock.value += 10 * IDLE_INTERVAL_MS;
  const settled = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  const queue = settled.body.cards;
  assert.equal(queue.length, IDLE_BACKLOG_CAP);

  // Simulate opening cards 1 & 2 of 8 one-by-one, then refreshing mid-sequence
  const seen1 = await api(running.base, "/api/idle/seen", { token, method: "POST", body: { instanceIds: [queue[0].instanceId] } });
  assert.deepEqual(seen1.body.acceptedInstanceIds, [queue[0].instanceId]);
  assert.equal(seen1.body.unseenCount, IDLE_BACKLOG_CAP - 1);

  const seen2 = await api(running.base, "/api/idle/seen", { token, method: "POST", body: { instanceIds: [queue[1].instanceId] } });
  assert.deepEqual(seen2.body.acceptedInstanceIds, [queue[1].instanceId]);
  assert.equal(seen2.body.unseenCount, IDLE_BACKLOG_CAP - 2);

  // Re-sending an already seen id must be a no-op (no double grant)
  const replay = await api(running.base, "/api/idle/seen", { token, method: "POST", body: { instanceIds: [queue[0].instanceId, queue[1].instanceId] } });
  assert.deepEqual(replay.body.acceptedInstanceIds, []);
  const afterRefresh = await api(running.base, "/api/home", { token });
  assert.equal(afterRefresh.body.state.unseenCount, IDLE_BACKLOG_CAP - 2);
  const afterRefreshSettle = await api(running.base, "/api/idle/settle", { token, method: "POST" });
  assert.equal(afterRefreshSettle.body.cards.length, IDLE_BACKLOG_CAP - 2);
  assert.deepEqual(
    afterRefreshSettle.body.cards.map((card) => card.instanceId),
    queue.slice(2).map((card) => card.instanceId),
  );

  // Open remaining 6 cards one-by-one
  for (const card of queue.slice(2)) {
    const res = await api(running.base, "/api/idle/seen", { token, method: "POST", body: { instanceIds: [card.instanceId] } });
    assert.deepEqual(res.body.acceptedInstanceIds, [card.instanceId]);
  }
  const finalState = await api(running.base, "/api/state", { token });
  assert.equal(finalState.body.unseenCount, 0);
  const totalOwned = Object.values(finalState.body.inventory || {}).reduce((sum, count) => sum + count, 0);
  assert.equal(totalOwned, IDLE_BACKLOG_CAP);
});
