import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { createKalpiApp } from "../server/app.js";
import { collectionStarCount } from "../server/achievements.js";
import { PostgresStore } from "../server/postgres-store.js";
import { referralLevelGate } from "../server/referral.js";
import { JsonStore } from "../server/store.js";
import { collectionStarCount as indexStarCount } from "../server/visible-sets.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, "..");
const projectRoot = path.resolve(appRoot, "..");

function marker(code) {
  return `referral-${code}`;
}

function referralPacks(state, code) {
  return (state.instances || []).filter((item) => item.acquiredBy === marker(code));
}

function pglitePool(db) {
  const run = (sql, params) => db.query(sql, params);
  return {
    query: run,
    connect: async () => ({
      query: run,
      release() {},
    }),
  };
}

async function migratedPglite() {
  const db = new PGlite();
  const migrationsDir = path.join(appRoot, "server/migrations");
  await db.exec(`
    CREATE TABLE IF NOT EXISTS kalpi_schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  for (const file of (await readdir(migrationsDir)).filter((name) => name.endsWith(".sql")).sort()) {
    await db.exec(await readFile(path.join(migrationsDir, file), "utf8"));
    await db.query(
      "INSERT INTO kalpi_schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING",
      [file.replace(/\.sql$/, "")],
    );
  }
  return db;
}

async function start(
  dataDir,
  clock,
  studioContentPath = path.join(appRoot, "data/studio-content.json"),
  databaseUrl = null,
  extras = {},
) {
  const handler = await createKalpiApp({
    dataDir,
    publicDir: path.join(appRoot, "public"),
    cardsPath: path.join(appRoot, "data/cards.json"),
    advocacyPath: path.join(appRoot, "data/advocacy.json"),
    sourcesPath: path.join(appRoot, "data/sources.json"),
    sequencesPath: path.join(appRoot, "data/editorial-sequences.json"),
    samplesPath: path.join(appRoot, "data/editorial-samples.json"),
    demoPackPath: path.join(appRoot, "data/demo-pack.json"),
    studioContentPath,
    specialsPath: path.join(appRoot, "data/specials-content.json"),
    presentationContentPath: path.join(appRoot, "data/presentation-content.json"),
    eventsPath: path.join(appRoot, "data/events.json"),
    achievementsPath: path.join(appRoot, "data/achievements.json"),
    avatarsPath: path.join(appRoot, "data/avatars.json"),
    assetsDir: path.join(projectRoot, "docs/design/assets"),
    docsDir: path.join(projectRoot, "docs"),
    debugEnabled: true,
    quizEnabled: false,
    databaseUrl,
    store: extras.store || null,
    testHooks: extras.testHooks || {},
    studioSecret: null,
    now: () => clock.value,
    numberedRandom: () => 0.99,
    rng: () => 0,
  });
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function api(base, route, { token, method = "GET", body } = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { raw: text };
  }
  return { status: response.status, body: parsed };
}

test("referral claim grants unseen like the calendar and credits on open", async () => {
  const source = await readFile(path.join(appRoot, "server/app.js"), "utf8");
  const claimAt = source.indexOf("async function claimReferral");
  const nextAt = source.indexOf("function ensureReferralPack");
  assert.ok(claimAt >= 0 && nextAt > claimAt);
  const claim = source.slice(claimAt, nextAt);
  assert.match(claim, /warehouse: false/);
  assert.doesNotMatch(claim, /creditNow/);
  assert.match(claim, /creditPrize/);
  assert.match(claim, /grantPrizePack\(inviter, pool, \{/);
  const grantAt = source.indexOf("async function grantReward(");
  const grantEnd = source.indexOf("async function grantPendingStreakReward");
  const calendarGrant = source.slice(grantAt, grantEnd);
  assert.match(calendarGrant, /warehouse: false/);
  assert.doesNotMatch(calendarGrant, /creditNow/);
});

test("a numbered copy is worth four stars, and a plain copy of the same card still counts once", () => {
  const cards = [{ id: "rare-card", rarity: "Rare" }];
  const numberedOnly = {
    inventory: { "rare-card": 1 },
    instances: [{ instanceId: "n", cardId: "rare-card", numberedIndex: 4 }],
    unseenPulls: [],
  };
  const both = {
    inventory: { "rare-card": 2 },
    instances: [
      { instanceId: "n", cardId: "rare-card", numberedIndex: 4 },
      { instanceId: "p", cardId: "rare-card" },
    ],
    unseenPulls: [],
  };
  const twoNumbered = {
    inventory: { "rare-card": 2 },
    instances: [
      { instanceId: "n1", cardId: "rare-card", numberedIndex: 4 },
      { instanceId: "n2", cardId: "rare-card", numberedIndex: 5 },
    ],
    unseenPulls: [],
  };
  const twoPlain = {
    inventory: { "rare-card": 2 },
    instances: [
      { instanceId: "p1", cardId: "rare-card" },
      { instanceId: "p2", cardId: "rare-card" },
    ],
    unseenPulls: [],
  };
  const waiting = {
    inventory: {},
    instances: [{ instanceId: "n", cardId: "rare-card", numberedIndex: 4 }],
    unseenPulls: ["n"],
  };
  assert.equal(collectionStarCount(numberedOnly, cards), 4);
  assert.equal(collectionStarCount(both, cards), 7);
  assert.equal(collectionStarCount(twoNumbered, cards), 4);
  assert.equal(collectionStarCount(twoPlain, cards), 3);
  assert.equal(collectionStarCount(waiting, cards), 0);
  assert.equal(indexStarCount({ "rare-card": 2 }, cards, { "rare-card": 1 }), 7);
  assert.equal(referralLevelGate({}), 4);
  assert.equal(referralLevelGate({ referral: { level: 4 } }), 4);
  assert.equal(referralLevelGate({ referral: { level: 2 } }), 2);
});

test("referral pack is paid once to the inviter at level 4 (26 different cards)", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-referral-"));
  const clock = { value: Date.parse("2026-10-04T12:00:00+03:00") };
  const running = await start(dataDir, clock);
  try {
    const config = await api(running.base, "/api/game-config");
    assert.equal(config.body.referral.level, 4);

    const inviter = await api(running.base, "/api/session", { method: "POST", body: {} });
    const inviterState = await api(running.base, "/api/state", { token: inviter.body.token });
    const code = inviterState.body.referralCode;
    assert.match(code, /^[A-Z0-9]{8}$/);
    assert.equal(inviterState.body.invitedBy, undefined);

    const created = await api(running.base, `/api/home?invite=${code}`);
    const inviteeToken = created.body.token;
    assert.notEqual(inviteeToken, inviter.body.token);
    assert.equal(created.body.state.starCount, 0);
    assert.equal(created.body.state.invitedBy, undefined);
    assert.equal(referralPacks(inviterState.body, created.body.state.referralCode).length, 0);

    const catalog = await api(running.base, "/api/catalog");
    const cards = catalog.body.cards;

    const settled = await api(running.base, "/api/idle/settle", { token: inviteeToken, method: "POST" });
    assert.ok(settled.body.cards.length > 0);
    const warehoused = await api(running.base, "/api/state", { token: inviteeToken });
    assert.equal(warehoused.body.starCount, 0);
    let inviterNow = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(inviterNow.body, warehoused.body.referralCode).length, 0);

    const seen = await api(running.base, "/api/idle/seen", {
      token: inviteeToken,
      method: "POST",
      body: { instanceIds: settled.body.cards.map((card) => card.instanceId) },
    });
    assert.ok(seen.body.starCount > 0);
    assert.ok(seen.body.progression.level < 4);
    // Idle seen replaces the client state; it must date the revealed cards for the binder sort.
    for (const pulled of settled.body.cards) assert.ok(seen.body.acquiredAt?.[pulled.cardId], `undated ${pulled.cardId}`);
    inviterNow = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(inviterNow.body, seen.body.referralCode).length, 0);
    const tooSoon = await api(running.base, "/api/referrals/claim", {
      token: inviter.body.token,
      method: "POST",
      body: { code: seen.body.referralCode },
    });
    assert.equal(tooSoon.status, 409);
    assert.equal(tooSoon.body.error, "REFERRAL_NOT_READY");

    const opened = await api(running.base, "/api/events", {
      token: inviteeToken,
      method: "POST",
      body: { type: "referral_opened", referralCode: code },
    });
    assert.equal(opened.status, 201);
    const invented = await api(running.base, "/api/events", {
      token: inviteeToken,
      method: "POST",
      body: { type: "referral_prize", referralCode: code },
    });
    assert.equal(invented.status, 400);
    const debugPull = await api(running.base, "/api/studio/debug-pull", {
      method: "POST",
      body: { rarity: 3 },
    });
    assert.equal(debugPull.status, 200);
    const afterNoise = await api(running.base, "/api/state", { token: inviteeToken });
    assert.equal(afterNoise.body.starCount, seen.body.starCount);
    inviterNow = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(inviterNow.body, afterNoise.body.referralCode).length, 0);

    let state = afterNoise.body;
    const owned = new Set(Object.keys(state.inventory || {}));
    for (const card of cards) {
      if (state.progression.level >= 4) break;
      if (owned.has(card.id)) continue;
      const unlocked = await api(running.base, "/api/debug/unlock-card", {
        token: inviteeToken,
        method: "POST",
        body: { cardId: card.id },
      });
      assert.equal(unlocked.status, 200);
      owned.add(card.id);
      if (unlocked.body.progression.level < 4) {
        inviterNow = await api(running.base, "/api/state", { token: inviter.body.token });
        assert.equal(referralPacks(inviterNow.body, state.referralCode).length, 0);
      }
      state = unlocked.body;
    }
    assert.ok(state.progression.level >= 4);
    const list = await api(running.base, "/api/referrals", { token: inviter.body.token });
    assert.equal(list.status, 200);
    assert.equal(JSON.stringify(list.body).includes(inviteeToken), false);
    const ready = list.body.referrals.find((item) => item.code === state.referralCode);
    assert.equal(ready.ready, true);
    assert.equal(ready.claimed, false);
    assert.equal(ready.level, 4);
    assert.equal(ready.cards, 26);
    inviterNow = await api(running.base, "/api/state", { token: inviter.body.token });
    const unseenBefore = inviterNow.body.unseenCount;
    assert.equal(referralPacks(inviterNow.body, state.referralCode).length, 0);

    const claimed = await api(running.base, "/api/referrals/claim", {
      token: inviter.body.token,
      method: "POST",
      body: { code: state.referralCode },
    });
    assert.equal(claimed.status, 200);
    assert.equal(claimed.body.state, undefined);
    // The claim hands back the granted copy so the client plays the normal in-place reveal.
    assert.equal(claimed.body.mode, "referral");
    assert.equal(claimed.body.cards.length, 3);
    const paidId = claimed.body.cards[0].instanceId;
    assert.ok(paidId);
    const afterClaim = await api(running.base, "/api/state", { token: inviter.body.token });
    const paid = referralPacks(afterClaim.body, state.referralCode);
    assert.equal(paid.length, 3);
    assert.ok(paid.every(({ seenAt }) => seenAt), "calendar-style open credits the copy in the same claim");
    assert.equal(afterClaim.body.unseenCount, unseenBefore, "referral packs are not warehouse holds");
    assert.equal(afterClaim.body.lastPack.mode, "referral");
    assert.equal(paid[0].cardId, afterClaim.body.lastPack.cards[0].cardId);
    assert.equal(claimed.body.cards[0].instanceId, paid[0].instanceId);
    assert.equal(claimed.body.cards[0].cardId, paid[0].cardId);
    assert.equal(claimed.body.packId, `referral-${paid[0].instanceId}`);
    assert.ok(afterClaim.body.inventory[paid[0].cardId] >= 1);
    assert.ok(afterClaim.body.acquiredAt[paid[0].cardId]);
    // Still there on a fresh read (a refresh).
    const reread = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(reread.body, state.referralCode).length, 3);
    assert.ok(reread.body.inventory[paid[0].cardId] >= 1);
    const claimedRow = claimed.body.referrals.find((item) => item.code === state.referralCode);
    assert.equal(claimedRow.claimed, true);
    assert.equal(claimedRow.ready, false);
    const inviteeAfter = await api(running.base, "/api/state", { token: inviteeToken });
    assert.equal(referralPacks(inviteeAfter.body, state.referralCode).length, 0);

    const repeatClaim = await api(running.base, "/api/referrals/claim", {
      token: inviter.body.token,
      method: "POST",
      body: { code: state.referralCode },
    });
    assert.equal(repeatClaim.status, 200);
    assert.equal(repeatClaim.body.state, undefined);
    assert.equal(repeatClaim.body.cards[0].instanceId, paid[0].instanceId);
    const afterRepeat = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(afterRepeat.body, state.referralCode).length, 3);

    const extra = cards.find((card) => !owned.has(card.id));
    const again = await api(running.base, "/api/debug/unlock-card", {
      token: inviteeToken,
      method: "POST",
      body: { cardId: extra.id },
    });
    assert.ok(again.body.starCount > 15);
    inviterNow = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(inviterNow.body, state.referralCode).length, 3);

    const stranger = await api(running.base, "/api/session", { method: "POST", body: {} });
    const stolen = await api(running.base, "/api/referrals/claim", {
      token: stranger.body.token,
      method: "POST",
      body: { code: state.referralCode },
    });
    assert.equal(stolen.status, 404);
    const late = await api(running.base, `/api/home?invite=${code}`, { token: stranger.body.token });
    assert.equal(late.body.token, stranger.body.token);
    const lateCard = cards.find((card) => card.rarity === "Rare");
    let lateState = late.body.state;
    const lateOwned = new Set(Object.keys(lateState.inventory || {}));
    for (const card of cards) {
      if (lateState.progression.level >= 4) break;
      if (lateOwned.has(card.id)) continue;
      const unlocked = await api(running.base, "/api/debug/unlock-card", {
        token: stranger.body.token,
        method: "POST",
        body: { cardId: card.id },
      });
      lateOwned.add(card.id);
      lateState = unlocked.body;
    }
    assert.ok(lateState.progression.level >= 4);
    const lateList = await api(running.base, "/api/referrals", { token: inviter.body.token });
    assert.equal(lateList.body.referrals.some((item) => item.code === lateState.referralCode), false);
    const lateClaim = await api(running.base, "/api/referrals/claim", {
      token: inviter.body.token,
      method: "POST",
      body: { code: lateState.referralCode },
    });
    assert.equal(lateClaim.status, 404);
    inviterNow = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(inviterNow.body, state.referralCode).length, 3);
    assert.equal(referralPacks(inviterNow.body, lateState.referralCode).length, 0);
    assert.equal(lateCard.rarity.startsWith("Rare"), true);
  } finally {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a referral link on first entrance uses the configured level gate", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-referral-gate-"));
  const studio = JSON.parse(await readFile(path.join(appRoot, "data/studio-content.json"), "utf8"));
  studio.gameConfig.referral = { level: 1 }; // ready at once; the real gate is covered above
  const studioPath = path.join(dataDir, "studio.json");
  await writeFile(studioPath, JSON.stringify(studio));
  const clock = { value: Date.parse("2026-10-04T12:00:00+03:00") };
  const running = await start(dataDir, clock, studioPath);
  try {
    const inviter = await api(running.base, "/api/home");
    const code = inviter.body.state.referralCode;
    const created = await api(running.base, "/api/session", { method: "POST", body: { invite: code.toLowerCase() } });
    const before = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(before.body, (await api(running.base, "/api/state", { token: created.body.token })).body.referralCode).length, 0);
    const catalog = await api(running.base, "/api/catalog");
    const commons = catalog.body.cards.filter((item) => item.rarity === "Common");
    const card = commons[0];
    const secondCard = commons[1];
    const unlocked = await api(running.base, "/api/debug/unlock-card", {
      token: created.body.token,
      method: "POST",
      body: { cardId: card.id },
    });
    assert.equal(unlocked.body.starCount, 1);
    const invitee = await api(running.base, "/api/state", { token: created.body.token });
    const renamed = await api(running.base, "/api/profile", {
      token: created.body.token,
      method: "POST",
      body: { displayName: "נועה" },
    });
    assert.equal(renamed.status, 200);
    const named = await api(running.base, "/api/referrals", { token: inviter.body.token });
    assert.equal(named.body.referrals.find((item) => item.code === invitee.body.referralCode).name, "נועה");
    const beforeClaim = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(beforeClaim.body, invitee.body.referralCode).length, 0);
    const claimed = await api(running.base, "/api/referrals/claim", {
      token: inviter.body.token,
      method: "POST",
      body: { code: invitee.body.referralCode },
    });
    assert.equal(claimed.status, 200);
    assert.equal(claimed.body.cards.length, 3);
    const afterNamed = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(afterNamed.body, invitee.body.referralCode).length, 3);
    assert.equal(referralPacks(invitee.body, invitee.body.referralCode).length, 0);
    const second = await api(running.base, "/api/session", {
      method: "POST",
      body: { invite: code },
    });
    const secondUnlocked = await api(running.base, "/api/debug/unlock-card", {
      token: second.body.token,
      method: "POST",
      body: { cardId: secondCard.id },
    });
    assert.equal(secondUnlocked.body.starCount, 1);
    const both = await api(running.base, "/api/referrals", { token: inviter.body.token });
    assert.equal(both.body.referrals.length, 2);
    assert.equal(both.body.referrals.find((item) => item.code === invitee.body.referralCode).claimed, true);
    const pending = both.body.referrals.find((item) => item.code === secondUnlocked.body.referralCode);
    assert.equal(pending.ready, true);
    assert.equal(pending.claimed, false);
    const repeat = await api(running.base, "/api/referrals/claim", {
      token: inviter.body.token,
      method: "POST",
      body: { code: invitee.body.referralCode },
    });
    assert.equal(repeat.status, 200);
    assert.equal(repeat.body.cards[0].instanceId, afterNamed.body.instances.find((item) => item.acquiredBy === marker(invitee.body.referralCode))?.instanceId);
    const afterNamedRepeat = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(afterNamedRepeat.body, invitee.body.referralCode).length, 3);
    const still = await api(running.base, "/api/state", { token: inviter.body.token });
    assert.equal(referralPacks(still.body, invitee.body.referralCode).length, 3);
    assert.equal(referralPacks(still.body, secondUnlocked.body.referralCode).length, 0);
  } finally {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("a shared card ref is the invite on a new player's first entrance", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-referral-share-"));
  const studio = JSON.parse(await readFile(path.join(appRoot, "data/studio-content.json"), "utf8"));
  studio.gameConfig.referral = { level: 2 };
  const studioPath = path.join(dataDir, "studio.json");
  await writeFile(studioPath, JSON.stringify(studio));
  const clock = { value: Date.parse("2026-10-04T12:00:00+03:00") };
  const running = await start(dataDir, clock, studioPath);
  try {
    const sharer = await api(running.base, "/api/home");
    const code = sharer.body.state.referralCode;
    const cardId = "LIK-M01-Q01";
    const landing = await fetch(`${running.base}/share/${cardId}?ref=${code}`);
    const html = await landing.text();
    assert.equal(landing.status, 200);
    assert.match(html, new RegExp(`ref=${code}`));
    assert.match(html, new RegExp(`card=${cardId}`));

    const arrived = await api(running.base, `/api/home?ref=${code}`);
    const inviteeToken = arrived.body.token;
    assert.notEqual(inviteeToken, sharer.body.token);
    const invitee = await api(running.base, "/api/state", { token: inviteeToken });
    let list = await api(running.base, "/api/referrals", { token: sharer.body.token });
    const row = list.body.referrals.find((item) => item.code === invitee.body.referralCode);
    assert.equal(row.ready, false);
    assert.equal(row.claimed, false);

    const other = await api(running.base, "/api/home");
    const stayed = await api(running.base, `/api/home?ref=${other.body.state.referralCode}`, { token: inviteeToken });
    assert.equal(stayed.body.token, inviteeToken);
    const otherList = await api(running.base, "/api/referrals", { token: other.body.token });
    assert.equal(otherList.body.referrals.length, 0);
    list = await api(running.base, "/api/referrals", { token: sharer.body.token });
    assert.equal(list.body.referrals.some((item) => item.code === invitee.body.referralCode), true);

    const stranger = await api(running.base, "/api/home?ref=ZZZZZZZZ");
    list = await api(running.base, "/api/referrals", { token: sharer.body.token });
    assert.equal(list.body.referrals.some((item) => item.code === stranger.body.state.referralCode), false);

    const catalog = await api(running.base, "/api/catalog");
    const [card, ...more] = catalog.body.cards.filter((item) => item.rarity === "Common" && item.idleEligible).slice(0, 5);
    const unlocked = await api(running.base, "/api/debug/unlock-card", {
      token: inviteeToken,
      method: "POST",
      body: { cardId: card.id },
    });
    assert.equal(unlocked.body.starCount, 1);
    // Five different cards are level 2, the gate here.
    for (const { id } of more) await api(running.base, "/api/debug/unlock-card", { token: inviteeToken, method: "POST", body: { cardId: id } });
    const claimed = await api(running.base, "/api/referrals/claim", {
      token: sharer.body.token,
      method: "POST",
      body: { code: invitee.body.referralCode },
    });
    assert.equal(claimed.status, 200);
    assert.equal(claimed.body.cards.length, 3);
    const afterShare = await api(running.base, "/api/state", { token: sharer.body.token });
    assert.equal(referralPacks(afterShare.body, invitee.body.referralCode).length, 3);
    const again = await api(running.base, "/api/referrals/claim", {
      token: sharer.body.token,
      method: "POST",
      body: { code: invitee.body.referralCode },
    });
    assert.equal(again.status, 200);
    assert.equal(again.body.cards[0].instanceId, claimed.body.cards[0].instanceId);
  } finally {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

async function writeOneStarStudio(dataDir) {
  const studio = JSON.parse(await readFile(path.join(appRoot, "data/studio-content.json"), "utf8"));
  studio.gameConfig.referral = { level: 1 }; // ready at once; the real gate is covered above
  const studioPath = path.join(dataDir, "studio.json");
  await writeFile(studioPath, JSON.stringify(studio));
  return studioPath;
}

async function readyOneStarInvite(running) {
  const inviter = await api(running.base, "/api/home");
  const code = inviter.body.state.referralCode;
  const created = await api(running.base, "/api/session", { method: "POST", body: { invite: code } });
  const catalog = await api(running.base, "/api/catalog");
  const card = catalog.body.cards.find((item) => item.rarity === "Common");
  const unlocked = await api(running.base, "/api/debug/unlock-card", {
    token: created.body.token,
    method: "POST",
    body: { cardId: card.id },
  });
  assert.equal(unlocked.body.starCount, 1);
  const invitee = await api(running.base, "/api/state", { token: created.body.token });
  return {
    inviterToken: inviter.body.token,
    inviteeToken: created.body.token,
    inviteeCode: invitee.body.referralCode,
  };
}

function claimOnce(base, token, code, headers = {}) {
  return fetch(`${base}/api/referrals/claim`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify({ code }),
  }).then(async (response) => ({ status: response.status, body: await response.json() }));
}

test("an unseen referral grant is credited on claim like a calendar open", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-referral-unseen-"));
  const studioPath = await writeOneStarStudio(dataDir);
  const clock = { value: Date.parse("2026-10-21T08:00:00+03:00") };
  const store = new JsonStore(path.join(dataDir, "state.json"), { now: () => clock.value, numberedRandom: () => 0.99 });
  const running = await start(dataDir, clock, studioPath, null, { store });
  try {
    const ready = await readyOneStarInvite(running);
    const catalog = await api(running.base, "/api/catalog");
    const card = catalog.body.cards.find((item) => item.rarity === "Common");
    const plantedId = "referral-unseen-open";
    const pulledAt = new Date(clock.value).toISOString();
    await store.withSession(ready.inviterToken, (inviter) => {
      inviter.instances ??= [];
      inviter.instances.push({
        instanceId: plantedId,
        cardId: card.id,
        finish: card.rarity,
        pulledAt,
        isNew: true,
        acquiredBy: marker(ready.inviteeCode),
        seenAt: null,
      });
    });
    const before = await api(running.base, "/api/state", { token: ready.inviterToken });
    assert.equal(before.body.inventory?.[card.id] || 0, 0);
    assert.equal(referralPacks(before.body, ready.inviteeCode).length, 1);
    assert.equal(referralPacks(before.body, ready.inviteeCode)[0].seenAt, null);
    const claimed = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode);
    assert.equal(claimed.status, 200);
    assert.equal(claimed.body.cards[0].instanceId, plantedId);
    assert.ok(claimed.body.cards[0].seenAt);
    const after = await api(running.base, "/api/state", { token: ready.inviterToken });
    const paid = referralPacks(after.body, ready.inviteeCode);
    assert.equal(paid.length, 1);
    assert.equal(paid[0].instanceId, plantedId);
    assert.ok(paid[0].seenAt);
    assert.ok(after.body.inventory[card.id] >= 1);
    assert.equal(after.body.lastPack.mode, "referral");
    assert.equal(after.body.lastPack.packId, `referral-${plantedId}`);
    const again = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode);
    assert.equal(again.status, 200);
    assert.equal(again.body.cards[0].instanceId, plantedId);
    assert.equal(referralPacks(store.getSession(ready.inviterToken), ready.inviteeCode).length, 1);
  } finally {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("file store: a mid-grant failure rolls back and a retry pays once", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-referral-fail-"));
  const studioPath = await writeOneStarStudio(dataDir);
  const clock = { value: Date.parse("2026-10-21T08:00:00+03:00") };
  const store = new JsonStore(path.join(dataDir, "state.json"), { now: () => clock.value, numberedRandom: () => 0.99 });
  const running = await start(dataDir, clock, studioPath, null, { store });
  try {
    const ready = await readyOneStarInvite(running);
    const failed = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode, {
      "x-kalpi-debug": "fail-referral-grant",
    });
    assert.equal(failed.status, 500);
    assert.equal(failed.body.error, "SERVER_ERROR");
    const invitee = store.getSession(ready.inviteeToken);
    assert.equal(invitee.referralRewardedAt, null);
    assert.equal(referralPacks(store.getSession(ready.inviterToken), ready.inviteeCode).length, 0);
    const retried = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode);
    assert.equal(retried.status, 200);
    assert.equal(retried.body.state, undefined);
    assert.equal(retried.body.cards.length, 3);
    const afterRetry = await api(running.base, "/api/state", { token: ready.inviterToken });
    assert.equal(referralPacks(afterRetry.body, ready.inviteeCode).length, 3);
    const again = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode);
    assert.equal(again.status, 200);
    assert.equal(again.body.cards[0].instanceId, retried.body.cards[0].instanceId);
    assert.equal(referralPacks(store.getSession(ready.inviterToken), ready.inviteeCode).length, 3);
  } finally {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("file store: claimed-without-pack self-heals on the next tap", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-referral-heal-"));
  const studioPath = await writeOneStarStudio(dataDir);
  const clock = { value: Date.parse("2026-10-21T08:00:00+03:00") };
  const store = new JsonStore(path.join(dataDir, "state.json"), { now: () => clock.value, numberedRandom: () => 0.99 });
  const running = await start(dataDir, clock, studioPath, null, { store });
  try {
    const ready = await readyOneStarInvite(running);
    await store.withSession(ready.inviteeToken, (invitee) => {
      invitee.referralRewardedAt = new Date(clock.value).toISOString();
    });
    assert.equal(store.getSession(ready.inviteeToken).referralRewardedAt != null, true);
    assert.equal(referralPacks(store.getSession(ready.inviterToken), ready.inviteeCode).length, 0);
    const healed = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode);
    assert.equal(healed.status, 200);
    assert.equal(healed.body.cards.length, 3);
    const afterHeal = await api(running.base, "/api/state", { token: ready.inviterToken });
    assert.equal(referralPacks(afterHeal.body, ready.inviteeCode).length, 3);
    assert.ok(healed.body.cards[0].instanceId);
  } finally {
    await running.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("postgres store: a mid-grant failure rolls back and a retry pays once", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-referral-pg-fail-"));
  const studioPath = await writeOneStarStudio(dataDir);
  const clock = { value: Date.parse("2026-10-21T08:00:00+03:00") };
  const db = await migratedPglite();
  const store = new PostgresStore("postgres://qa@127.0.0.1:1/none", {
    pool: pglitePool(db),
    now: () => clock.value,
    numberedRandom: () => 0.99,
  });
  const running = await start(dataDir, clock, studioPath, null, { store });
  try {
    const ready = await readyOneStarInvite(running);
    const failed = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode, {
      "x-kalpi-debug": "fail-referral-grant",
    });
    assert.equal(failed.status, 500);
    await store.refresh();
    const invitee = await store.hydrateSession(ready.inviteeToken);
    const inviter = await store.hydrateSession(ready.inviterToken);
    assert.equal(invitee.referralRewardedAt, null);
    assert.equal(referralPacks(inviter, ready.inviteeCode).length, 0);
    const retried = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode);
    assert.equal(retried.status, 200);
    assert.equal(retried.body.cards.length, 3);
    const afterPgRetry = await api(running.base, "/api/state", { token: ready.inviterToken });
    assert.equal(referralPacks(afterPgRetry.body, ready.inviteeCode).length, 3);
    const again = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode);
    assert.equal(again.status, 200);
    assert.equal(again.body.cards[0].instanceId, retried.body.cards[0].instanceId);
    await store.refresh();
    const after = await store.hydrateSession(ready.inviterToken);
    assert.equal(referralPacks(after, ready.inviteeCode).length, 3);
  } finally {
    await running.close();
    await db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("postgres store: claimed-without-pack self-heals on the next tap", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-referral-pg-heal-"));
  const studioPath = await writeOneStarStudio(dataDir);
  const clock = { value: Date.parse("2026-10-21T08:00:00+03:00") };
  const db = await migratedPglite();
  const store = new PostgresStore("postgres://qa@127.0.0.1:1/none", {
    pool: pglitePool(db),
    now: () => clock.value,
    numberedRandom: () => 0.99,
  });
  const running = await start(dataDir, clock, studioPath, null, { store });
  try {
    const ready = await readyOneStarInvite(running);
    await store.withSession(ready.inviteeToken, (invitee) => {
      invitee.referralRewardedAt = new Date(clock.value).toISOString();
    });
    await store.refresh();
    const flagged = await store.hydrateSession(ready.inviteeToken);
    const before = await store.hydrateSession(ready.inviterToken);
    assert.ok(flagged.referralRewardedAt);
    assert.equal(referralPacks(before, ready.inviteeCode).length, 0);
    const healed = await claimOnce(running.base, ready.inviterToken, ready.inviteeCode);
    assert.equal(healed.status, 200);
    assert.equal(healed.body.cards.length, 3);
    const afterPgHeal = await api(running.base, "/api/state", { token: ready.inviterToken });
    assert.equal(referralPacks(afterPgHeal.body, ready.inviteeCode).length, 3);
  } finally {
    await running.close();
    await db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
