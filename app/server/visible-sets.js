import { collectionStars } from "./stars.js";

export const LIVE_RELEASE_SET_IDS = Object.freeze([
  "party-leaders",
  "party-slot-2",
  "decisions",
  "records",
  "set-5",
  "set-6",
  "set-7",
  "set-8",
  "set-9",
  "set-10",
  "set-11",
  "set-12",
  "set-13",
]);

export function isLiveReleaseSet(id, extraLiveIds = []) {
  if (!id) return false;
  if (LIVE_RELEASE_SET_IDS.includes(id)) return true;
  if (Array.isArray(extraLiveIds) && extraLiveIds.includes(id)) return true;
  return String(id).startsWith("week-");
}

export function isPlayerPromoCard(card) {
  return card?.walkout?.kind === "promo" && card?.eventOnly === true;
}

export function visiblePlayerCards(cards = [], extraLiveIds = []) {
  return cards.filter((card) => isLiveReleaseSet(card.releaseSetId, extraLiveIds) || isPlayerPromoCard(card));
}

export function visibleReleaseSets(sets = [], extraLiveIds = []) {
  return sets.filter((set) => isLiveReleaseSet(set.id, extraLiveIds));
}

export function cardIndexFromCatalog(cards = []) {
  return visiblePlayerCards(cards).map((card) => ({
    id: card.id,
    set: card.set,
    setNameHe: card.setNameHe || card.setName || card.set,
    rarity: card.rarity || "Common",
    releaseSetId: card.releaseSetId,
  }));
}

export function collectionStarCount(inventory = {}, cardIndex = [], numberedByCard = {}) {
  return collectionStars(inventory, cardIndex, numberedByCard, { unknown: "skip" });
}
