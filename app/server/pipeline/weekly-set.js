import { rarityWeightsForCounts } from "../pack-config.js";
import { computeCoverageScore, normalizeQuoteFingerprint } from "./daily-scrape.js";

/**
 * Applies to every card of every set, whatever the weekly style: the card
 * only works if players instantly recognise the real politician.
 */
export const LIKENESS_GUIDELINE = [
  "Likeness (mandatory): the subject must be instantly recognizable as the real, present-day person.",
  "Preserve their actual facial structure: head and face shape, jawline, hairline and hair, brow, eye shape and spacing, nose, mouth, ears, beard or facial hair, skin tone, apparent age and build, and signature accessories (kippah, glasses, etc.).",
  "Keep their characteristic expressions and mannerisms (typical smile, frown, gaze, how they hold their head).",
  "Satire lives in the situation, pose and props; facial features may be only gently exaggerated, never swapped for a generic face, aged, beautified or changed in ethnicity.",
  "Frame the card so the face is large and clearly readable (roughly a fifth of the card height or more), even in full-figure scenes.",
  "When reference photos are supplied, match the face to them.",
].join(" ");

export const DEFAULT_STYLE_PRESET = Object.freeze({
  themeName: "דודל · שרבוט בעט",
  stylePrompt: [
    "Hand-drawn doodle-scribble illustration, like a quick sketchbook or notebook-margin drawing made with a black felt-tip pen, fineliner or soft pencil.",
    "Loose, fast, searching lines: several overlapping sketchy strokes instead of one clean contour, open line ends, slight wobble, lines that overshoot corners, a few stray construction marks left in.",
    "Shading only with quick scribbled hatching and loose cross-hatching in one direction, no smooth tones, no painted fills, no gradients.",
    "Doodle accents around the subject: short motion lines, little swooshes, swirls, sparkle and burst marks, dots and small arrows, drawn in the same pen.",
    "Black-and-white ink doodle on plain white or off-white paper with lots of empty white space; color ONLY on the one or two key story elements of the card (e.g. a suit, a flag, blood) as flat marker spots slightly off the lines — faces, skin, hair and everything else stay black-and-white line and hatching.",
    "Vertical 3:4 card composition, clear single focal point, zero text, zero letters, zero numbers, zero watermarks, zero frame borders.",
  ].join(" "),
  visualContext: "זירת הכנסת והפוליטיקה הישראלית — שרבוט/דודל בעט, כמו בשולי מחברת",
  paletteNotes: "דיו כהה (#1F2421) על נייר לבן-שמנת (#FAF7F0); עד שני צבעי הדגשה בטוש: אדום (#C4302B) וכחול ממלכתי (#1B3A6B)",
  negativePrompt:
    "photorealistic photograph, 3D CGI render, painterly rendering, watercolor washes, full-color fills, smooth gradients, airbrushed shading, polished clean vector art, glossy AI sheen, anime, generic or unrecognizable face, Hebrew text, English text, captions, speech bubbles, logos, watermark, extra fingers, split screen, frame border",
  styleAnchorUrl: "/design-assets/hero-art-naama-lazimi.png",
  // Style sheets attached to every image request (files in pipeline/style-refs/).
  styleReferences: ["doodle-pencil-hands.png", "doodle-marker-sheet.png"],
  provider: "auto",
  model: "",
});

export function normalizeStylePreset(input = {}) {
  return {
    themeName: String(input?.themeName ?? DEFAULT_STYLE_PRESET.themeName).trim(),
    stylePrompt: String(input?.stylePrompt ?? DEFAULT_STYLE_PRESET.stylePrompt).trim(),
    visualContext: String(input?.visualContext ?? DEFAULT_STYLE_PRESET.visualContext).trim(),
    paletteNotes: String(input?.paletteNotes ?? DEFAULT_STYLE_PRESET.paletteNotes).trim(),
    negativePrompt: String(input?.negativePrompt ?? DEFAULT_STYLE_PRESET.negativePrompt).trim(),
    styleAnchorUrl: String(input?.styleAnchorUrl ?? DEFAULT_STYLE_PRESET.styleAnchorUrl).trim(),
    styleReferences: (Array.isArray(input?.styleReferences) ? input.styleReferences : DEFAULT_STYLE_PRESET.styleReferences)
      .map((name) => String(name).trim())
      .filter((name) => /^[a-z0-9._-]+\.(png|jpe?g|webp)$/i.test(name)),
    provider: ["auto", "gemini", "openai", "flux"].includes(input?.provider) ? input.provider : "auto",
    model: String(input?.model ?? "").trim(),
  };
}

export function isoWeekSlug(ms = Date.now()) {
  const date = new Date(ms);
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return {
    year: utc.getUTCFullYear(),
    week: weekNo,
    id: `week-${utc.getUTCFullYear()}-w${String(weekNo).padStart(2, "0")}`,
    shortCode: `W${String(weekNo).padStart(2, "0")}`,
    nameHe: `שבוע ${weekNo} · ${utc.getUTCFullYear()}`,
    nameEn: `Week ${weekNo} (${utc.getUTCFullYear()})`,
  };
}

/**
 * The wide, shared "system prompt" for a whole set: art style, medium, colors,
 * weekly world/theme and the negative prompt. Identical for every card in the
 * set, defined once in Step 2, and prepended at generation time.
 */
export function buildSharedArtSystemPrompt(stylePreset = {}) {
  const preset = normalizeStylePreset(stylePreset);
  return [
    preset.stylePrompt,
    LIKENESS_GUIDELINE,
    preset.visualContext ? `Weekly theme & setting context (shared by every card in this set): ${preset.visualContext}.` : "",
    preset.paletteNotes ? `Color palette guidance (shared): ${preset.paletteNotes}.` : "",
    preset.negativePrompt ? `Avoid: ${preset.negativePrompt}.` : "",
  ].filter(Boolean).join("\n");
}

/** The per-card reference only: this politician, this quote's scene and mood. */
export function buildCardArtReference(card = {}) {
  const subject = [card.speakerNameEn, card.speakerNameHe].filter(Boolean).join(" / ");
  const trimEnd = (s) => String(s || "").trim().replace(/[.\s]+$/, "");
  const scene = trimEnd(card.suggestedScene || card.sceneHint)
    || `Israeli politician ${subject} delivering a sharp political remark in the Knesset corridor or podium`;
  const context = trimEnd(card.contextHe);
  return [
    `Subject: recognizable editorial portrait of Israeli political figure ${subject}.`,
    `Scene & expression: ${scene}.`,
    context ? `Editorial context (for visual mood only, render NO text): ${context}.` : "",
  ].filter(Boolean).join("\n");
}

/** Final prompt sent to the image API = shared set system prompt + per-card reference. */
export function buildCardArtPrompt(stylePreset = {}, card = {}) {
  return [buildSharedArtSystemPrompt(stylePreset), buildCardArtReference(card)]
    .filter(Boolean)
    .join("\n");
}

function selectBalancedCandidates(candidates = [], { targetCount = 10, maxPerSpeaker = 1, allCards = [] } = {}) {
  const scored = candidates.map((cand) => ({
    ...cand,
    effectiveScore: Number(cand.coverageScore) || computeCoverageScore({
      speakerNameHe: cand.speakerNameHe,
      partyId: cand.partyId,
      existingCards: allCards,
    }),
  }));
  scored.sort((a, b) => b.effectiveScore - a.effectiveScore
    || Date.parse(b.reviewedAt || b.createdAt || 0) - Date.parse(a.reviewedAt || a.createdAt || 0));

  const picked = [];
  const speakerCounts = new Map();
  const partyCounts = new Map();
  const usedIds = new Set();

  // Pass 1: diversify parties and cap speakers at maxPerSpeaker
  for (const limit of [maxPerSpeaker, maxPerSpeaker + 1]) {
    for (const cand of scored) {
      if (picked.length >= targetCount) break;
      if (usedIds.has(cand.id)) continue;
      const spKey = normalizeQuoteFingerprint(cand.speakerNameHe);
      const spCount = speakerCounts.get(spKey) || 0;
      if (spCount >= limit) continue;
      const partyCount = partyCounts.get(cand.partyId || "OTHER") || 0;
      if (limit === maxPerSpeaker && partyCount >= 3 && scored.length > targetCount) continue;
      picked.push(cand);
      usedIds.add(cand.id);
      speakerCounts.set(spKey, spCount + 1);
      partyCounts.set(cand.partyId || "OTHER", partyCount + 1);
    }
  }
  return picked;
}

export async function composeWeeklySet({
  store,
  allCards = [],
  setId = null,
  nameHe = null,
  nameEn = null,
  targetCount = 10,
  packWeight = 30,
  stylePreset = {},
  candidateIds = null,
  nowMs = Date.now(),
} = {}) {
  const week = isoWeekSlug(nowMs);
  const id = String(setId || week.id).trim().toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const normalizedId = id.startsWith("week-") ? id : `week-${id}`;
  const approved = await store.listQuoteCandidates({ status: "approved", limit: 300 });
  const handPicked = Array.isArray(candidateIds) && candidateIds.length > 0;
  const pool = handPicked
    ? approved.filter((c) => candidateIds.includes(c.id))
    : approved;
  if (!pool.length) {
    return { error: "NO_APPROVED_CANDIDATES" };
  }
  // A hand-picked list is the editor's decision: keep every pick, in the given
  // order. Balancing (party spread, speaker caps) applies only to auto-compose.
  const chosen = handPicked
    ? candidateIds.map((id) => pool.find((c) => c.id === id)).filter(Boolean).slice(0, 40)
    : selectBalancedCandidates(pool, {
      targetCount: Math.max(1, Math.min(20, Number(targetCount) || 10)),
      maxPerSpeaker: 1,
      allCards,
    });
  const preset = normalizeStylePreset(stylePreset);
  const existingSets = await store.listWeeklySets();
  const nextOrder = Math.max(10, ...existingSets.map((s) => Number(s.orderIndex) || 10)) + 1;

  const rarityCounts = { Common: 0, Uncommon: 0, Rare: 0 };
  const cards = chosen.map((cand, index) => {
    const num = String(index + 1).padStart(2, "0");
    // Rarity is NOT decided here or in Step 1/2. Step 3 (after every card's art
    // is approved) will assign ★/★★/★★★ by pull-rate percentages. Until then
    // every composed card carries the neutral placeholder below.
    const rarity = "Common";
    rarityCounts[rarity] = (rarityCounts[rarity] || 0) + 1;
    const cardRecord = {
      id: `${normalizedId.toUpperCase()}-${num}`,
      setId: normalizedId,
      candidateId: cand.id,
      displayCode: `${week.shortCode}-${num}`,
      speakerNameHe: cand.speakerNameHe,
      speakerNameEn: cand.speakerNameEn || "",
      partyId: cand.partyId || "",
      rarity,
      cardKind: cand.cardKind === "moment" ? "moment" : "quote",
      quoteText: cand.displayText || cand.originalText,
      quoteStatus: cand.quoteStatus || "exact",
      sourceUrl: cand.sourceUrl || "",
      sourceLabel: cand.publisher || cand.sourceUrl || "",
      contextHe: cand.contextHe || "",
      suggestedScene: cand.suggestedScene || "",
      artPrompt: "",
      artUrl: "",
      artMeta: {},
      artStatus: "pending",
      cardOrder: index + 1,
    };
    // Stored per card is ONLY the per-card reference (politician + scene).
    // The shared set system prompt is applied at generation time, so editing
    // the set style in Step 2 updates every card without rebuilding prompts.
    cardRecord.artPrompt = buildCardArtReference(cardRecord);
    return cardRecord;
  });

  const saved = await store.saveWeeklySet({
    id: normalizedId,
    nameHe: String(nameHe || week.nameHe).trim(),
    nameEn: String(nameEn || week.nameEn).trim(),
    orderIndex: nextOrder,
    status: "draft",
    stylePreset: preset,
    packWeight: Math.max(1, Math.min(1000, Number(packWeight) || 30)),
    rarities: rarityWeightsForCounts(rarityCounts),
    cards,
  });
  return { set: saved };
}

export function validateSetForPublish(weeklySet) {
  const blockers = [];
  if (!weeklySet) return { ok: false, blockers: ["SET_NOT_FOUND"] };
  const cards = weeklySet.cards || [];
  if (!cards.length) blockers.push("הסט ריק — יש להוסיף לפחות קלף אחד.");
  for (const card of cards) {
    if (!String(card.quoteText || "").trim()) {
      blockers.push(`${card.displayCode}: חסר ציטוט.`);
    }
    if (!String(card.sourceUrl || "").trim()) {
      blockers.push(`${card.displayCode}: חסר קישור מקור מאומת.`);
    }
    if (card.artStatus !== "approved" || !String(card.artUrl || "").trim()) {
      blockers.push(`${card.displayCode} (${card.speakerNameHe}): האיור טרם אושר.`);
    }
  }
  return { ok: blockers.length === 0, blockers };
}
