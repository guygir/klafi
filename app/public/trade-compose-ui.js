export const TRADE_SIDE_MAX = 3;

export function emptyTradeSide() {
  return { mode: "and", cardIds: [""], slotSets: [""] };
}

export function tradeModeHintHe(mode) {
  return mode === "or"
    ? "מספיק קלף אחד מהרשימה."
    : "צריך את כל הקלפים ברשימה.";
}

export function sideJoinLabel(mode, index) {
  if (index <= 0) return "";
  return mode === "or" ? "או" : "+";
}

export function offeredCardIds(trade) {
  if (!trade) return [];
  if (Array.isArray(trade.offeredCardIds) && trade.offeredCardIds.length) return trade.offeredCardIds;
  return trade.offeredCardId ? [trade.offeredCardId] : [];
}

export function sideNeedsPick(mode, cardIds) {
  return mode === "or" && (cardIds?.length || 0) > 1;
}

export function tradeComposeCardsInSet(cards, setKey) {
  if (!setKey) return [];
  const releaseId = String(setKey).replace(/^release:/, "");
  return (cards || []).filter((candidate) => (candidate.releaseSetId || "other") === releaseId);
}

export function sortTradeComposeOffered(cards, ownedCount, title) {
  return [...(cards || [])].sort((left, right) => {
    const countDiff = ownedCount(right) - ownedCount(left);
    if (countDiff) return countDiff;
    return String(title(left) || "").localeCompare(String(title(right) || ""), "he");
  });
}

export function sortTradeComposeWanted(cards, holderCount, title) {
  return [...(cards || [])].sort((left, right) => {
    const holderDiff = holderCount(right) - holderCount(left);
    if (holderDiff) return holderDiff;
    return String(title(left) || "").localeCompare(String(title(right) || ""), "he");
  });
}

export function orderTradeComposeSlotCards(cards, sideKey, { ownedCount, holderCount, title }) {
  return sideKey === "wanted"
    ? sortTradeComposeWanted(cards, holderCount, title)
    : sortTradeComposeOffered(cards, ownedCount, title);
}

/** Want-side catalog: missing-only, or every tradeable regular card. */
export function tradeComposeWantPool(cards, { missingOnly = true, ownedCount }) {
  const list = Array.isArray(cards) ? cards : [];
  if (!missingOnly) return list.slice();
  return list.filter((card) => (Number(ownedCount?.(card)) || 0) <= 0);
}

/** Drop want picks that left the pool; keep a set if it still has cards. */
export function keepValidTradeComposeWanted(side, pool, setKeyOf) {
  const ids = new Set((pool || []).map((card) => card.id));
  const setKeys = new Set((pool || []).map((card) => setKeyOf(card)));
  const cardIds = [...(side?.cardIds || [])];
  const slotSets = [...(side?.slotSets || [])];
  while (slotSets.length < cardIds.length) slotSets.push("");
  for (let i = 0; i < cardIds.length; i += 1) {
    if (cardIds[i] && !ids.has(cardIds[i])) {
      cardIds[i] = "";
      if (slotSets[i] && !setKeys.has(slotSets[i])) slotSets[i] = "";
    }
  }
  return { ...side, cardIds, slotSets };
}

/** Same visual count both dropdowns use: "15x", including "0x". */
export function tradeComposeCountTag(count) {
  const n = Math.max(0, Math.round(Number(count) || 0));
  return `${Number.isFinite(n) ? n : 0}x`;
}

/** OR rails: first tap on an unhighlighted card only highlights. Second tap opens the viewer. AND never uses this. */
export function tradeOrChipTapOpensDialog(alreadyPicked) {
  return Boolean(alreadyPicked);
}

/**
 * The trade form's starting draft after the player's own offer timed out with nobody accepting it:
 * the newest offer of theirs, when it expired. Cards they no longer hold (offered) or can no longer
 * ask for (wanted) are dropped. Null when there is nothing to refill.
 */
export function expiredTradeDraft(trades, { canOffer = () => true, canWant = () => true } = {}) {
  const mine = (trades || [])
    .filter((trade) => trade?.ownedByCurrent)
    .sort((left, right) => Date.parse(right.createdAt || 0) - Date.parse(left.createdAt || 0));
  const latest = mine[0];
  if (!latest || latest.status !== "expired") return null;
  const side = (ids, fallback, mode, keep) => {
    const list = (Array.isArray(ids) && ids.length ? ids : [fallback]).filter(Boolean).filter(keep);
    return { mode: mode === "or" ? "or" : "and", cardIds: list.slice(0, TRADE_SIDE_MAX) };
  };
  const offered = side(latest.offeredCardIds, latest.offeredCardId, latest.offeredMode, canOffer);
  const wanted = side(latest.wantedCardIds, latest.wantedCardId, latest.wantedMode, canWant);
  if (!offered.cardIds.length && !wanted.cardIds.length) return null;
  return { tradeId: latest.tradeId, offered, wanted };
}

/** The form is untouched: one empty slot on each side. */
export function tradeComposeIsEmpty(compose) {
  return ["offered", "wanted"].every((key) => !(compose?.[key]?.cardIds || []).some(Boolean));
}
