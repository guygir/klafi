/**
 * Ranks and prestige, shared by the server and the client.
 *
 * A player who reaches the last rank (ראש הממשלה) may start over by choice: the level returns to 1,
 * the cards stay, and the prestige count and its emblem go up by one. The climb
 * starts from zero: cards held before the prestige add nothing, and each different card counts once,
 * when it is next opened from a pack or a bonus. A second copy in the same climb adds nothing.
 */
export const PRESTIGE_NAME = "פרסטיז׳";

export function rankNameAt(level, ranks = []) {
  const at = Math.max(1, Math.round(Number(level) || 1));
  return ranks[Math.min(at, ranks.length) - 1] || "";
}

/** { count, cards, at }: how many times, the different cards opened since the last one, and when it happened. */
export function prestigeOf(session) {
  const saved = session?.prestige;
  return {
    count: Math.max(0, Math.floor(Number(saved?.count) || 0)),
    cards: Array.isArray(saved?.cards) ? saved.cards : [],
    at: saved?.at || null,
  };
}

/** Adds opened copies to the current climb. A numbered copy counts on its own, as it does on the first climb. */
export function trackPrestigeCards(session, instances = []) {
  const prestige = prestigeOf(session);
  if (!prestige.count || !instances.length) return;
  const cards = new Set(prestige.cards);
  for (const { cardId, instanceId, numberedIndex } of instances) cards.add(Number(numberedIndex) > 0 ? `${cardId}#${instanceId}` : cardId);
  session.prestige = { ...prestige, cards: [...cards] };
}

/** What the level ladder counts: every different card held at first, those opened since a prestige after it. */
export function climbProgress(session, unique, isEligible = () => true) {
  const { count, cards } = prestigeOf(session);
  return count ? cards.filter((key) => isEligible(key.split("#")[0])).length : unique;
}

/** Emblem metals, two prestiges each; from the ninth on it stays at the last one. */
const METALS = Object.freeze([
  { name: "ארד", light: "#e3ab78", dark: "#8a4f24", ribbon: "#175b56" },
  { name: "כסף", light: "#eef1f4", dark: "#7f8a95", ribbon: "#27507e" },
  { name: "זהב", light: "#f7dc8b", dark: "#a97c19", ribbon: "#8c1f2f" },
  { name: "אזמרגד", light: "#8fe0b8", dark: "#146b4c", ribbon: "#b38d3f" },
  { name: "אודם", light: "#ff9d9d", dark: "#8f1530", ribbon: "#b38d3f" },
]);

export function prestigeMetal(count) {
  return METALS[Math.min(METALS.length, Math.max(1, Math.ceil(Number(count) / 2))) - 1];
}

let emblemSeq = 0;

/** SVG emblem: a sealed ballot shield in the prestige's metal, its number, and one star or two. `locked`: a padlock and no number, for a player without a prestige. */
export function prestigeEmblem(count, { locked = false } = {}) {
  const n = locked ? 1 : Math.max(0, Math.floor(Number(count) || 0));
  if (!n) return "";
  const { light, dark, ribbon } = prestigeMetal(n);
  const id = `prestige-${emblemSeq += 1}`;
  const star = (x) => `<path transform="translate(${x} 11.4)" d="M0-3.4 1-1.1 3.4-.9 1.6.8 2.1 3.2 0 1.9-2.1 3.2-1.6.8-3.4-.9-1-1.1z" fill="#fff" stroke="${dark}" stroke-width=".5"/>`;
  const stars = n > 8 || n % 2 === 0 ? `${star(19)}${star(29)}` : star(24);
  return `<svg class="prestige-emblem" viewBox="0 0 48 56" aria-hidden="true" focusable="false">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${light}"/><stop offset=".5" stop-color="${dark}"/><stop offset="1" stop-color="${light}"/></linearGradient></defs>
    <path d="M9 38 5 54l8-4 5 5 4-14zM39 38l4 16-8-4-5 5-4-14z" fill="${ribbon}"/>
    <path d="M24 2 43 8v17c0 11-8 18-19 23C13 43 5 36 5 25V8z" fill="url(#${id})" stroke="${dark}" stroke-width="1.4"/>
    <path d="M24 6.5 39 11v14c0 8.6-6 14-15 18.3C15 39 9 33.6 9 25V11z" fill="${dark}" fill-opacity=".55" stroke="${light}" stroke-width="1"/>
    ${locked
    ? `<g fill="none" stroke="#fff" stroke-width="2.4"><path d="M19.5 24v-4a4.5 4.5 0 0 1 9 0v4"/><rect x="16.5" y="24" width="15" height="11" rx="2" fill="#fff" stroke="none"/></g>`
    : `${stars}
    <text x="24" y="32" text-anchor="middle" font-family="inherit" font-size="${n > 9 ? 15 : 19}" font-weight="700" fill="#fff">${n}</text>`}
  </svg>`;
}
