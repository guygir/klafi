/**
 * Which sets drop in packs, which are finished, and which count toward level. Shared by the server
 * and the client.
 *
 * Rotation: the newest ROTATION_SIZE opened sets drop in packs. When a new set opens, the oldest of
 * them is finished: it never drops again, its artwork is open for everyone in the gallery (live-version sets
 * only, so no beta sets; not in the binder, which holds only the player's own cards), and its cards stay tradeable.
 *
 * Level counts every set of the current group (from set-9 נובמבר on), finished or not, and never
 * restarts by date (only by prestige, see ranks.js). Group 1 is the beta (the sets before December
 * 2026); group 2 is the live version and has no successor. New sets go into group 2 with their opening time.
 * A set missing from every group belongs to group 1.
 */
export const ROTATION_SIZE = 4;

export const SEASONS = Object.freeze([
  Object.freeze({
    id: 1,
    nameHe: "בטא",
    setIds: Object.freeze(["party-leaders", "party-slot-2", "decisions", "records", "set-5", "set-6", "set-7", "set-8"]),
    startsAt: null,
  }),
  Object.freeze({
    id: 2,
    nameHe: "המשחק הרשמי",
    setIds: Object.freeze(["set-9", "set-10", "set-11", "set-12", "set-13"]),
    // Same times as runtimeAvailableFrom in studio-content.json (a test keeps them equal).
    opensAt: Object.freeze({
      "set-9": "2026-12-01T00:00:00+02:00",
      "set-10": "2026-12-05T00:00:00+02:00",
      "set-11": "2026-12-12T00:00:00+02:00",
      "set-12": "2026-12-25T00:00:00+02:00",
      "set-13": "2027-01-01T00:00:00+02:00",
    }),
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

/** The current group's opened sets, oldest first. Group 1 has no opening times: all of it counts as opened. */
function openedSetIds(nowMs) {
  const now = Number(nowMs);
  const { setIds, opensAt } = seasonById(currentSeasonId(nowMs));
  return opensAt ? setIds.filter((id) => Date.parse(opensAt[id]) <= now) : [...setIds];
}

/** A listed set whose opening time has not come: hidden from players until then. */
export function isUpcomingSet(setId, nowMs = Date.now()) {
  const opensAt = seasonById(seasonOfSet(setId)).opensAt?.[setId];
  return Boolean(opensAt) && Date.parse(opensAt) > Number(nowMs);
}

/** Sets that drop in packs at this time, oldest first. */
export function rotationSetIds(nowMs = Date.now()) {
  const opened = openedSetIds(nowMs);
  return seasonById(currentSeasonId(nowMs)).opensAt ? opened.slice(-ROTATION_SIZE) : opened;
}

export function isSetInRotation(setId, nowMs = Date.now()) {
  const current = currentSeasonId(nowMs);
  if (seasonOfSet(setId) !== current) return false;
  return seasonById(current).opensAt ? rotationSetIds(nowMs).includes(setId) : true;
}

/** A set that dropped once and no longer does: open artwork, still tradeable. Unlisted sets (promos) are not. */
export function isFinishedSet(setId, nowMs = Date.now()) {
  const current = currentSeasonId(nowMs);
  if (SEASONS.some((season) => season.id < current && season.setIds.includes(setId))) return true;
  return openedSetIds(nowMs).includes(setId) && !isSetInRotation(setId, nowMs);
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
