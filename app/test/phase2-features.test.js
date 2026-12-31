import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createKalpiApp } from "../server/app.js";
import { runtimePaths } from "../server/runtime.js";
import { runtimeSet5Card } from "../server/public-catalog.js";

async function startApp(t, extra = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-phase2-"));
  const handler = await createKalpiApp({
    ...runtimePaths(),
    dataDir,
    debugEnabled: true,
    databaseUrl: null,
    ...extra,
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  return { base };
}

async function api(base, pathname, { method = "GET", token, body, headers = {} } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, body: json };
}

test("Set 5 runtime catalog strips internal English editorial notes from player copy", () => {
  const card = runtimeSet5Card({
    n: 21,
    nameHe: "מירי רגב",
    nameEn: "Miri Regev",
    displayText: "שקט!",
    rarity: "Uncommon",
    notes: "Guy called this a Banger. Preserve all of this in metadata.",
    sources: [],
    art: { status: "approved", artKey: "set5-21", note: "864x1152 JPEG clean-shaven baked-in text" },
  });
  assert.equal(card.body, "");
  assert.doesNotMatch(card.whyItMatters, /Banger|Preserve/i);
  assert.doesNotMatch(card.walkout.selectionRationale, /Banger|Preserve/i);
  assert.doesNotMatch(card.walkout.context, /JPEG|baked-in/i);
  assert.doesNotMatch(card.source, /Source pending/i);
});

test("malformed klafi_session cookie never crashes routes and failed achievement claim never locks out later claim", async (t) => {
  const { base } = await startApp(t);
  // Malformed percent-encoded session cookie must gracefully ignore instead of throwing URIError 500
  const badCookie = await api(base, "/api/catalog", { headers: { cookie: "klafi_session=%ZZ" } });
  assert.equal(badCookie.status, 200);

  const token = (await api(base, "/api/session", { method: "POST" })).body.token;
  // Premature claim with deterministic key returns 409 and MUST NOT be cached in idempotency
  const premature = await api(base, "/api/rewards/achievement", {
    method: "POST",
    token,
    headers: { "x-idempotency-key": "ach-reward-faction-pick" },
    body: { achievementId: "faction-pick" },
  });
  assert.equal(premature.status, 409);
  assert.equal(premature.body.error, "ACHIEVEMENT_NOT_EARNED");

  // Now earn the badge and retry with the EXACT SAME deterministic key -> must succeed (201)
  const factionId = badCookie.body.cards.find(({ set }) => set && set !== "SYS" && set !== "set-5").set;
  await api(base, "/api/faction", { method: "POST", token, body: { factionId } });
  const retry = await api(base, "/api/rewards/achievement", {
    method: "POST",
    token,
    headers: { "x-idempotency-key": "ach-reward-faction-pick" },
    body: { achievementId: "faction-pick" },
  });
  assert.equal(retry.status, 201);
  assert.equal(retry.body.cards.length, 1);
  assert.ok(retry.body.state.inventory[retry.body.cards[0].cardId] >= 1, "reward card credited immediately to inventory");
});

test("earned achievement rewards grant exact tier-matched star pulls (1★ simple, 2★ medium, 3★ hard) once only", async (t) => {
  const { base } = await startApp(t);
  const boot = await api(base, "/api/session", { method: "POST" });
  const token = boot.body.token;
  const catalog = await api(base, "/api/catalog", { token });
  const byId = new Map(catalog.body.cards.map((c) => [c.id, c]));
  const factionId = catalog.body.cards.find(({ set }) => set && set !== "SYS" && set !== "set-5").set;

  // Picking a faction earns the simple "faction-pick" badge (1-star Common reward).
  const picked = await api(base, "/api/faction", {
    method: "POST",
    token,
    body: { factionId },
  });
  assert.equal(picked.status, 200);
  const badge = picked.body.achievements.find(({ id }) => id === "faction-pick");
  assert.equal(badge?.earned, true);
  assert.equal(badge?.rewardClaimed, false);
  assert.equal(badge?.reward?.stars, 1);

  const claim = await api(base, "/api/rewards/achievement", {
    method: "POST",
    token,
    body: { achievementId: "faction-pick" },
  });
  assert.equal(claim.status, 201);
  assert.equal(claim.body.cards.length, 1);
  const grantedCard = byId.get(claim.body.cards[0].cardId);
  assert.ok(String(grantedCard?.rarity || "").startsWith("Common"), `simple badge grants 1-star Common, got ${grantedCard?.rarity}`);
  assert.equal(
    claim.body.state.achievements.find(({ id }) => id === "faction-pick")?.rewardClaimed,
    true,
  );

  // Trigger once only: second claim with a new idempotency key is rejected.
  const second = await api(base, "/api/rewards/achievement", {
    method: "POST",
    token,
    headers: { "x-idempotency-key": "second-attempt" },
    body: { achievementId: "faction-pick" },
  });
  assert.equal(second.status, 409);
  assert.equal(second.body.error, "ALREADY_CLAIMED");
});

test("trades unlock permanently at level 4 (26 different cards) and allow up to 3 active open offers", async (t) => {
  const { base } = await startApp(t);
  const owner = (await api(base, "/api/session", { method: "POST" })).body.token;
  const accepter = (await api(base, "/api/session", { method: "POST" })).body.token;
  const catalog = (await api(base, "/api/catalog", { token: owner })).body.cards.filter((c) => c.idleEligible && ["set-10", "set-11"].includes(c.releaseSetId));
  const levelIds = catalog.map(({ id }) => id);

  // Below level 4, trading is locked.
  await api(base, "/api/debug/unlock-card", { method: "POST", token: owner, body: { cardId: catalog[0].id } });
  const lockedState = await api(base, "/api/state", { token: owner });
  assert.equal(lockedState.body.tradeUnlocked, false);
  assert.equal(lockedState.body.tradeUnlockTarget, 26);
  assert.equal(lockedState.body.tradeUnlockLevel, 4);
  const blocked = await api(base, "/api/trades", {
    method: "POST",
    token: owner,
    body: { offeredCardId: catalog[0].id, wantedCardId: catalog[1].id },
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error, "TRADE_LOCKED_MIN_CARDS");

  // 25 different cards are still level 3; the 26th opens trades for good.
  const climb = async (token, from, to) => {
    let body;
    for (const id of levelIds.slice(from, to)) body = (await api(base, "/api/debug/unlock-card", { method: "POST", token, body: { cardId: id } })).body;
    return body;
  };
  const at25 = await climb(owner, 0, 25);
  assert.deepEqual([at25.progression.climbed, at25.progression.level, at25.tradeUnlocked], [25, 3, false]);
  assert.equal((await climb(owner, 25, 26)).tradeUnlocked, true);
  await climb(accepter, 5, 31);
  const unlockedState = await api(base, "/api/state", { token: owner });
  assert.equal(unlockedState.body.tradeUnlocked, true);
  assert.equal(unlockedState.body.maxActiveTrades, 3);

  // Create 3 concurrent active offers (different offered cards) -> all 3 succeed!
  for (let i = 0; i < 3; i += 1) {
    const res = await api(base, "/api/trades", {
      method: "POST",
      token: owner,
      body: { offeredCardId: catalog[i].id, wantedCardId: catalog[40 + i].id },
    });
    assert.equal(res.status, 201, `offer ${i + 1} should succeed`);
  }

  // 4th concurrent open offer is blocked with ACTIVE_TRADE_EXISTS.
  const fourth = await api(base, "/api/trades", {
    method: "POST",
    token: owner,
    body: { offeredCardId: catalog[3].id, wantedCardId: catalog[44].id },
  });
  assert.equal(fourth.status, 409);
  assert.equal(fourth.body.error, "ACTIVE_TRADE_EXISTS");
});

test("trades stay open for whoever already passed level 4 on an older ladder, in an older season or before a prestige", async () => {
  const { slimPublicState } = await import("../server/slim-state.js");
  const shell = { idleCardIds: ["a"], seasonIdleCardIds: {}, cardIndex: [], totals: {}, gameConfig: { progression: { rankNames: Array.from({ length: 15 }, (_, i) => `r${i}`) } } };
  const open = (session) => {
    const state = slimPublicState({ inventory: { a: 1 }, ...session }, shell, Date.parse("2027-01-02T10:00:00.000Z"));
    assert.deepEqual([state.tradeUnlockLevel, state.tradeUnlockTarget, state.referralLevel], [4, 26, 4]);
    return state.tradeUnlocked;
  };
  assert.equal(open({}), false);
  assert.equal(open({ highestRank: 3, season: 2 }), false);
  assert.equal(open({ tradeUnlocked: true }), true, "opened under the old 15-card rule");
  assert.equal(open({ highestRank: 4, season: 2 }), true);
  assert.equal(open({ seasonHistory: [{ season: 1, level: 5 }] }), true);
  assert.equal(open({ prestige: { count: 1, cards: [] } }), true);
});
