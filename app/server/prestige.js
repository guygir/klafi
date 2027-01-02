import { prestigeOf } from "../public/ranks.js";
import { heldNumberedCopies, progressionUnique, regularInventory, regularInventoryOf } from "./numbered.js";
import { numberedHeldByCard } from "./stars.js";

/**
 * After a prestige only new things move the level: cards the player never had before it, from packs,
 * prizes or trades, and every numbered copy opened since. So a further climb takes new sets.
 *
 * session.prestige = { count, at, held, numbered }: `held` lists the cards the player ever had as a
 * regular copy, `numbered` the numbered copies held per card, both at the moment of the prestige.
 * Cards traded away before it stay in `held`, so trading a card away and back adds nothing.
 */
const isNumbered = (instance) => Number(instance?.numberedIndex) > 0;

function everHeld(session, opened = () => true) {
  const unseen = new Set(session.unseenPulls || []);
  return (session.instances || [])
    .filter((instance) => instance?.cardId && !isNumbered(instance) && !unseen.has(instance.instanceId) && opened(instance))
    .map(({ cardId }) => cardId);
}

/** Start over by choice: level and its rewards restart, the prestige count goes up. Cards and stamps are untouched. */
export function startPrestige(session, nowMs = Date.now()) {
  const before = prestigeOf(session);
  session.prestige = {
    count: before.count + 1,
    at: new Date(nowMs).toISOString(),
    held: [...new Set([...(before.held || []), ...Object.keys(regularInventoryOf(session)), ...everHeld(session)])].sort(),
    numbered: { ...numberedHeldByCard(session) },
  };
  session.highestRank = 1;
  session.claimedRankRewards = [];
}

/**
 * A prestige taken in the first days of January 2027 kept no `held`: every different card opened since
 * counted. Rebuilds `held` from the card history. Needs the full session. Returns true when it changed it.
 */
export function upgradePrestige(session) {
  const { count, held, at } = prestigeOf(session);
  if (!count || held) return false;
  const start = Date.parse(at) || 0;
  const openedSince = (instance) => Date.parse(instance?.seenAt) > start;
  const since = {};
  for (const cardId of everHeld(session, openedSince)) since[cardId] = (since[cardId] ?? 0) + 1;
  const before = Object.entries(regularInventoryOf(session)).filter(([cardId, copies]) => copies > (since[cardId] ?? 0)).map(([cardId]) => cardId);
  const numbered = {};
  for (const copy of heldNumberedCopies(session)) if (!openedSince(copy)) numbered[copy.cardId] = (numbered[copy.cardId] ?? 0) + 1;
  session.prestige = {
    count,
    at,
    held: [...new Set([...before, ...everHeld(session, (instance) => !openedSince(instance))])].sort(),
    numbered,
  };
  return true;
}

/** What the level ladder counts. Shared by the full state and slim home so both agree. */
export function climbProgress(session, inventory = {}, numberedByCard = {}, isEligible = () => true) {
  const { count, held, numbered, cards } = prestigeOf(session);
  if (!count) return progressionUnique(inventory, numberedByCard, isEligible);
  // Not upgraded yet (see upgradePrestige): the old count, until the player's next action.
  if (!held) return cards.filter((key) => isEligible(key.split("#")[0])).length;
  const had = new Set(held);
  let climbed = Object.keys(regularInventory(inventory, numberedByCard)).filter((id) => !had.has(id) && isEligible(id)).length;
  for (const [cardId, copies] of Object.entries(numberedByCard || {})) {
    if (isEligible(cardId)) climbed += Math.max(0, Math.min(Number(inventory?.[cardId]) || 0, Number(copies) || 0) - (Number(numbered[cardId]) || 0));
  }
  return climbed;
}
