import test from "node:test";
import assert from "node:assert/strict";
import { expiredTradeDraft, tradeComposeIsEmpty, emptyTradeSide } from "../public/trade-compose-ui.js";

const mine = (overrides) => ({
  tradeId: "t1",
  ownedByCurrent: true,
  status: "expired",
  createdAt: "2026-12-01T10:00:00.000Z",
  offeredMode: "or",
  wantedMode: "and",
  offeredCardIds: ["a", "b"],
  wantedCardIds: ["x"],
  ...overrides,
});

test("an expired own offer becomes the form's draft", () => {
  assert.deepEqual(expiredTradeDraft([mine()]), {
    tradeId: "t1",
    offered: { mode: "or", cardIds: ["a", "b"] },
    wanted: { mode: "and", cardIds: ["x"] },
  });
});

test("only the newest own offer counts, and only when it expired", () => {
  const newerOpen = mine({ tradeId: "t2", status: "open", createdAt: "2026-12-02T10:00:00.000Z" });
  assert.equal(expiredTradeDraft([mine(), newerOpen]), null);
  assert.equal(expiredTradeDraft([mine({ status: "accepted" })]), null);
  assert.equal(expiredTradeDraft([mine({ status: "cancelled" })]), null);
  assert.equal(expiredTradeDraft([mine({ ownedByCurrent: false })]), null);
  const olderAccepted = mine({ tradeId: "t0", status: "accepted", createdAt: "2026-11-20T10:00:00.000Z" });
  assert.equal(expiredTradeDraft([olderAccepted, mine()]).tradeId, "t1");
});

test("cards the player can no longer offer or ask for are dropped", () => {
  const draft = expiredTradeDraft([mine()], { canOffer: (id) => id !== "a", canWant: () => false });
  assert.deepEqual(draft.offered.cardIds, ["b"]);
  assert.deepEqual(draft.wanted.cardIds, []);
  assert.equal(expiredTradeDraft([mine()], { canOffer: () => false, canWant: () => false }), null);
});

test("legacy single-card offers refill too", () => {
  const draft = expiredTradeDraft([mine({ offeredCardIds: undefined, wantedCardIds: [], offeredCardId: "a", wantedCardId: "x", offeredMode: undefined })]);
  assert.deepEqual(draft.offered, { mode: "and", cardIds: ["a"] });
  assert.deepEqual(draft.wanted, { mode: "and", cardIds: ["x"] });
});

test("the form counts as untouched only with every slot empty", () => {
  assert.equal(tradeComposeIsEmpty({ offered: emptyTradeSide(), wanted: emptyTradeSide() }), true);
  assert.equal(tradeComposeIsEmpty({ offered: { cardIds: ["a"] }, wanted: emptyTradeSide() }), false);
});
