import { seasonOfCard, startedSeasons } from "../public/seasons.js";
import { regularInventory } from "./numbered.js";
import { collectionStars } from "./stars.js";

export const COLLECTOR_BOARD_SIZE = 10;

export function takeCollectorBoard(allCollectors, size = COLLECTOR_BOARD_SIZE) {
  const ranked = Array.isArray(allCollectors) ? allCollectors : [];
  const board = ranked.slice(0, size);
  const current = ranked.find((entry) => entry.current);
  if (current && !board.some((entry) => entry.current)) {
    if (board.length < size) board.push(current);
    else board[size - 1] = current;
  }
  return {
    collectors: board,
    collectorCount: ranked.length,
    yourCollectorRank: current?.rank ?? null,
  };
}

/** Total opened numbered copies in a { cardId: copies } bag. */
export function numberedTotal(bag = {}) {
  return Object.values(bag || {}).reduce((sum, copies) => sum + Math.max(0, Math.round(Number(copies) || 0)), 0);
}

/**
 * Numbered board: players holding at least one opened numbered copy, most copies first, then stars.
 * Same top-N plus "your rank" shape as the collector board. Entries carry display names only.
 */
export function takeNumberedBoard(allCollectors, size = COLLECTOR_BOARD_SIZE) {
  const ranked = (Array.isArray(allCollectors) ? allCollectors : [])
    .filter((entry) => Number(entry?.numbered) > 0)
    .map((entry) => ({ ...entry }))
    .sort((a, b) => b.numbered - a.numbered || b.stars - a.stars || b.ownedUnique - a.ownedUnique)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
  const { collectors, collectorCount, yourCollectorRank } = takeCollectorBoard(ranked, size);
  return {
    numberedCollectors: collectors,
    numberedCollectorCount: collectorCount,
    yourNumberedRank: yourCollectorRank,
  };
}

/** Prestige board: players with at least one prestige, most first, then current level, then stars. */
export function takePrestigeBoard(allCollectors, size = COLLECTOR_BOARD_SIZE) {
  const ranked = (Array.isArray(allCollectors) ? allCollectors : [])
    .filter((entry) => Number(entry?.prestige) > 0)
    .sort((a, b) => b.prestige - a.prestige || b.rankLevel - a.rankLevel || b.stars - a.stars)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
  return takeCollectorBoard(ranked, size);
}

/**
 * One collector board per started season, from that season's cards only (stars and unique cards).
 * Rows are { entry, inventory, numbered }: entry is the all-season board entry. A season board lists
 * players with at least one star in it, plus the current player.
 */
export function collectorBoardsBySeason(rows = [], cards = [], nowMs = Date.now(), size = COLLECTOR_BOARD_SIZE) {
  const byId = cards instanceof Map ? cards : new Map((cards || []).map((card) => [card.id, card]));
  const boards = {};
  for (const { id: season } of startedSeasons(nowMs)) {
    const ids = new Set([...byId.values()].filter((card) => seasonOfCard(card) === season).map((card) => card.id));
    const keep = (bag) => Object.fromEntries(Object.entries(bag || {}).filter(([cardId]) => ids.has(cardId)));
    const ranked = rows
      .map(({ entry, inventory, numbered }) => {
        const own = keep(inventory);
        const held = keep(numbered);
        return {
          ...entry,
          ownedUnique: Object.keys(regularInventory(own, held)).length,
          stars: collectionStars(own, byId, held, { unknown: "skip" }),
          numbered: numberedTotal(held),
        };
      })
      .filter((entry) => entry.stars > 0 || entry.current)
      .sort((a, b) => b.stars - a.stars || b.ownedUnique - a.ownedUnique || b.packs - a.packs)
      .map((entry, index) => ({ ...entry, rank: index + 1 }));
    boards[season] = takeCollectorBoard(ranked, size);
  }
  return boards;
}
