/**
 * Seasons group release sets. Only the current season's sets open in packs and count toward level;
 * older seasons stay in the binder as their own album. Shared by the server and the client.
 * A set missing from every season belongs to season 1.
 */
export const SEASONS = Object.freeze([
  Object.freeze({
    id: 1,
    nameHe: "עונה 1",
    setIds: Object.freeze(["party-leaders", "party-slot-2", "decisions", "records", "set-5", "set-6", "set-7", "set-8"]),
    startsAt: null,
  }),
  Object.freeze({
    id: 2,
    nameHe: "עונה 2",
    setIds: Object.freeze(["set-9", "set-10", "set-11", "set-12"]),
    startsAt: "2026-12-01T00:00:00+02:00",
  }),
]);

const SEASON_BY_SET = new Map(SEASONS.flatMap((season) => season.setIds.map((id) => [id, season.id])));

export function seasonOfSet(setId) {
  return SEASON_BY_SET.get(setId) || 1;
}

export function seasonOfCard(card) {
  return seasonOfSet(card?.releaseSetId);
}

function startMs(season) {
  const ms = season?.startsAt ? Date.parse(season.startsAt) : 0;
  return Number.isFinite(ms) ? ms : 0;
}

export function startedSeasons(nowMs = Date.now()) {
  const now = Number(nowMs);
  const at = Number.isFinite(now) ? now : Date.now();
  return SEASONS.filter((season) => startMs(season) <= at);
}

export function currentSeasonId(nowMs = Date.now()) {
  return startedSeasons(nowMs).reduce((best, season) => Math.max(best, season.id), 1);
}

/** A set listed in a season that ended: its cards no longer drop but stay tradeable. Unlisted sets (promos) are not. */
export function isPastSeasonSet(setId, nowMs = Date.now()) {
  const current = currentSeasonId(nowMs);
  return SEASONS.some((season) => season.id < current && season.setIds.includes(setId));
}

export function seasonById(id) {
  return SEASONS.find((season) => season.id === Number(id)) || SEASONS[0];
}

export function seasonNameHe(id) {
  return seasonById(id).nameHe;
}

/** Public summary for state payloads: the current season plus every season that has started. */
export function publicSeasons(nowMs = Date.now()) {
  return {
    current: currentSeasonId(nowMs),
    seasons: startedSeasons(nowMs).map(({ id, nameHe, setIds, startsAt }) => ({ id, nameHe, setIds: [...setIds], startsAt })),
  };
}
