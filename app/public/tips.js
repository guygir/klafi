export const TIPS_COOKIE = "klafi_tips";
export const TIPS_STORAGE = "klafi:tips";
export const PAGES_STORAGE = "klafi:page-tips";
export const TIPS_MAX_AGE = 31536000;

export const TIPS_STEPS = Object.freeze([
  {
    id: 1,
    ring: "#pack-action",
    emptyRing: 'button[data-nav="binder"]',
    title: "ברכותיי על הקלף החדש!",
    body: "לחצו לאוסף כדי להכניס אותו לאלבום שלכם.",
  },
]);

export const CARD_CALLOUTS = Object.freeze([
  { n: 1, sel: ".card-quote-zone", label: "ציטוט", side: "start" },
  { n: 2, sel: ".card-name-zone", label: "שם", side: "start" },
  { n: 3, sel: ".card-party-zone", label: "מפלגה", side: "start" },
  { n: 4, sel: ".card-rarity-run, .card-image-meta .card-meta-end strong, .card-image-meta strong", label: "נדירות", side: "end" },
  { n: 5, sel: ".card-code-tag", label: "סדרה", side: "end" },
]);

export const PAGE_GUIDES = Object.freeze({
  home: Object.freeze([
    {
      ring: ".today-hero",
      pad: 8,
      radius: 16,
      title: "המטרה",
      body: "מטרת המשחק היא לאסוף כמה שיותר קלפים של הפוליטיקאים המועמדים לבחירות 2026. כל קלף של פוליטיקאי מכיל ציטוט שלו. פותחים, קוראים, לומדים להכיר את כולם!\n\nיש קלפים יותר נפוצים, ויש כאלו יותר נדירים. יש גם קלפים עם עותק אחד בלבד בארץ… חושבים שתוכלו להשיג אותם?",
    },
    {
      ring: "#today-open-cue, .today-open-copy, #home-title, #cooldown-copy",
      ringUnion: true,
      pad: 8,
      radius: 14,
      title: "היום",
      body: "זה מסך היום. כל שלוש שעות, גם בלי שתבואו לבקר, נצברת לכם חבילה לפתיחה, עד מקסימום 8 חבילות. השעון שמתחת לכותרת מראה מתי תקבלו את החבילה הבאה.",
    },
    {
      ring: "#open-pack",
      arrowTo: "#cooldown-copy",
      title: "פתיחה",
      body: "יש חבילות שמחכות? לחצו על «פתיחת קלף» כדי לראות מה קיבלתם!",
    },
    {
      ring: "#level-avatar-button, #level-streak, #player-name",
      ringUnion: true,
      pad: 16,
      padX: 16,
      clipPad: 2,
      radius: 14,
      title: "האווטאר",
      body: "כאן התמונה שלכם שתופיע בטבלאות הניקוד, ביחד עם המפלגה בה אתם תומכים (אם תרצו לסמן), ורצף הכניסות שלכם מופיעים. לחיצה פותחת את הפרופיל לעריכה. זה השם (הזמני) שלך שיופיע בליגות, תחרויות וטבלאות - לחץ עליו כדי לשנות.",
    },
    {
      ring: "#profile-panel-invite",
      pad: 10,
      radius: 12,
      place: "above",
      profilePanel: "invite",
      title: "הזמנת חברים",
      body: "רוצים להזמין חבר? לחצו על «הזמנת חברים». העתיקו את הקישור ושלחו לחברים. משתמש חדש שנכנס למשחק לראשונה מהקישור, ומגיע ל-**15★**, מזכה אתכם בחבילה מתנה!",
    },
    {
      ring: ".today-docket",
      title: "המרוץ",
      body: "כאן מופיעים מירוץ המפלגות וטבלת האספנים.\n\nחושבים שתוכלו להיות בטופ?",
    },
    {
      ring: ".bottom-nav",
      pad: 4,
      radius: 14,
      place: "above",
      title: "הניווט",
      body: "למטה, תפריט הניווט: היום, אוסף, הישגים וקהילה.\n\nבקרו בכל אחת מהאופציות כדי לגלות כל מה שיש למשחק להציע!\n\nבנוסף, תוכלו לדווח על באגים ולבקש פיצ׳רים.",
    },
    {
      ring: "#open-pack",
      title: "יאללה, בואו נפתח!",
      body: "יאללה, בואו נפתח!",
    },
  ]),
  pack: Object.freeze([]),
  card: Object.freeze([
    {
      ring: "#pack-view.active .walkout .kalpi-card.stage-portrait, #dialog-card .kalpi-card",
      title: "הקלף",
      body: "בקלף הפוליטיקאי ניתן לראות ציטוט שלו (1), שמו (2), מפלגתו (3), נדירות הקלף (4) ואת הסט והמספר של הקלף (5) - המייצגים את מיקומו באלבום.",
      place: "top",
      hideLegend: true,
      callouts: CARD_CALLOUTS,
    },
    {
      ring: "#pack-action",
      emptyRing: 'button[data-nav="binder"]',
      title: "הוספה לאוסף",
      body: "ברכותיי על הקלף החדש! לחצו לאוסף כדי להכניס אותו לאלבום שלכם.",
    },
  ]),
  binder: Object.freeze([
    {
      ring: ".binder-stats-row, .binder-head",
      ringUnion: true,
      pad: 6,
      radius: 14,
      title: "האלבום",
      body: "כאן ניתן לראות את כל הקלפים במשחק.\n\nניתן למיין על פי מפלגות, סטים של קלפים, והאם הם כבר באוסף או לא.\n\nרוצים להשוויץ לחברים? «שיתוף האלבום» למעלה מאפשר לכם לשלוח את האוסף שלכם לחברים, אבל אל תדאגו - הקלפים עצמם נשארים אצלכם.",
    },
    {
      ring: "#earned-badge-list, .collection-star-count, .binder-badge-medals",
      emptyRing: "#earned-badge-rail",
      ringUnion: true,
      pad: 6,
      radius: 14,
      title: "תגים וכוכבים",
      body: "למעלה נמצאים התגים שהשגתם - סימני היכר לעבודתכם הקשה, ואחריהם כוכבי האוסף, המסמלים את שווי האוסף - קלפים יותר נדירים מביאים יותר כוכבים.",
    },
    {
      ring: "#binder-filters",
      emptyRing: "#binder-grid, #binder-empty",
      arrowTo: "#binder-grid .binder-shared-card, #binder-grid button",
      title: "הסדרות",
      body: "אפשר לסנן לפי סדרה או מפלגה. תנסו ללחוץ על קלף שהשגתם! לחיצה פותחת את הקלף ומראה מקור לציטוט ואופציות לשיתוף.",
    },
    {
      ring: "#binder-grid",
      emptyRing: "#binder-empty",
      title: "גודל השורה",
      body: "אפשר לצבוט את האלבום כדי לשנות כמה קלפים בשורה. צביטה פנימה מוסיפה קלפים, צביטה החוצה מגדילה אותם. כל קלף נשאר שלם, כולל השם.",
    },
  ]),
  achievements: Object.freeze([
    {
      ring: "#achievement-tiers",
      pad: 8,
      radius: 12,
      title: "הישגים",
      body: "ישנם שלושה עמודים של הישגים אפשריים: הקלים, הבינוניים והקשים. לחצו כדי לעבור ביניהם ולראות מה המשימות על הפרק.",
    },
    {
      ring: "#achievement-grid, #achievements-empty",
      ringUnion: true,
      place: "above",
      pad: 6,
      radius: 12,
      title: "התגים",
      body: "לכל תג יש מד התקדמות שמראה לכם כמה אתם קרובים להשיג את התג. התגים הנדירים ביותר שלכם יופיעו גם מעל האלבום.",
    },
  ]),
  growth: Object.freeze([
    {
      ring: "#community-sections, #community-tabs",
      ringUnion: true,
      pad: 3,
      radius: 8,
      title: "קהילה",
      body: "בקהילה ניתן להחליף קלפים עם חבריכם - הציעו טרייד או בדקו הצעות פתוחות. למעלה שלושה אזורים: החלפות, המירוץ, והמפלגה שלי.",
    },
    {
      ring: "#community-panel-trade, #community-tab-trade",
      title: "החלפות",
      body: "כאן מפרסמים הצעה להחלפה. אפשר עד שלושה קלפים בכל צד. «כולם (וגם)» דורש את כל הקלפים, «אחד (או)» נותן למקבל לבחור קלף אחד. רק אחרי שאישרו את ההצעה ההחלפה מתבצעת.",
    },
    {
      ring: "#community-tab-open-trades",
      title: "הצעות פתוחות",
      body: "לוח של הצעות שאחרים פרסמו. בוחרים הצעה ומאשרים. אם כתוב «או», בוחרים איזה קלף נותנים ומקבלים. ניתן לפלטר לפי איזה קלפים אתם רוצים לתת או לקבל כדי לצמצם את האופציות לרלוונטיות בלבד.",
    },
    {
      ring: "#community-section-race",
      pad: 6,
      radius: 10,
      title: "המירוץ",
      body: "«המירוץ» פותח ליגות - התחרו עם חבריכם, מי האספן הכי טוב - ואספנים, טבלת המובילים של כל השחקנים.",
    },
    {
      ring: "#community-section-party",
      pad: 6,
      radius: 10,
      title: "המפלגה שלי",
      body: "«המפלגה שלי» פותחת את האתגר - מי הביא הכי הרבה כוכבים למפלגה שבחרתם - ומפלגות, סכום הכוכבים של כל מי שבחר במפלגה. אולי אלו אתם?",
    },
  ]),
  dialog: Object.freeze([
    {
      ring: "#dialog-card",
      title: "הקלף",
      body: "הקלף, הציטוט, והמקור מופיעים כאן. מי לא אוהב להתרפק על הקלף הנדיר שהוא קיבל? תמיד כיף להסתכל…\n\nניתן כאן גם לראות לכמה עוד אנשים במשחק יש את הקלף הזה.",
    },
    {
      ring: "#dialog-whatsapp, #dialog-instagram, .dialog-actions",
      ringUnion: true,
      pad: 8,
      radius: 14,
      title: "שיתוף",
      body: "רוצים להשוויץ לחברים במה ששלפתם?\n\nשלחו להם תמונה של הקלף. לא לדאוג, זה רק לראות - לא לגעת.",
    },
  ]),
});

const PULL_PAGES = Object.freeze(["pull", "pack", "card"]);

export function parseTipsCookie(header) {
  const match = String(header || "").match(/(?:^|;\s*)klafi_tips=(on|off)(?:;|$)/);
  return match?.[1] || null;
}

export function readTipsPref(env = globalThis) {
  try {
    const fromCookie = parseTipsCookie(env.document?.cookie);
    if (fromCookie) return fromCookie;
    const stored = env.localStorage?.getItem(TIPS_STORAGE);
    if (stored === "on" || stored === "off") return stored;
  } catch {
    // Private mode / blocked storage: fail quiet, default on.
  }
  return "on";
}

export function writeTipsPref(value, env = globalThis) {
  const next = value === "off" ? "off" : "on";
  try {
    env.document.cookie = `${TIPS_COOKIE}=${next}; Max-Age=${TIPS_MAX_AGE}; Path=/; SameSite=Lax`;
  } catch {}
  try {
    env.localStorage.setItem(TIPS_STORAGE, next);
  } catch {}
  return next;
}

export function shouldAutoOpen(pref, flags) {
  return pref === "on" && Boolean(flags?.homeActive) && !flags?.started;
}

export function readSeenPages(env = globalThis) {
  try {
    const raw = env.localStorage?.getItem(PAGES_STORAGE);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

export function writeSeenPages(seen, env = globalThis) {
  const next = seen && typeof seen === "object" ? seen : {};
  try {
    env.localStorage?.setItem(PAGES_STORAGE, JSON.stringify(next));
  } catch {}
  return next;
}

export function markPageSeen(page, env = globalThis) {
  if (!page) return readSeenPages(env);
  const seen = readSeenPages(env);
  seen[page] = true;
  return writeSeenPages(seen, env);
}

export function unmarkPageSeen(page, env = globalThis) {
  const seen = readSeenPages(env);
  if (page) delete seen[page];
  delete seen["*"];
  return writeSeenPages(seen, env);
}

export function mutePageGuides(env = globalThis) {
  const seen = readSeenPages(env);
  seen["*"] = true;
  return writeSeenPages(seen, env);
}

export function resetAllPageGuides(env = globalThis) {
  return writeSeenPages({}, env);
}

export function shouldAutoOpenPage(seen, page, flags = {}) {
  if (page === "binder" && flags.guestBinder) return false;
  return Boolean(page && PAGE_GUIDES[page]?.length && !seen?.["*"] && !seen?.[page]);
}

/** One-time binder callout. Same seen-page + tips-off gates as the numbered tip. */
export function shouldShowRecycleTip({
  view = "",
  dialogOpen = false,
  packActive = false,
  tipsOff = false,
  seen = false,
  maxPlain = 0,
} = {}) {
  if (tipsOff || seen) return false;
  if (packActive || dialogOpen) return false;
  if (view !== "binder") return false;
  return Number(maxPlain) >= 3;
}

export function activeGuidePage(flags, seen = {}) {
  if (flags?.cardRevealed && !seen?.card && !seen?.["*"]) return "card";
  if (flags?.dialogOpen) return "dialog";
  if (flags?.homeActive) return "home";
  if (flags?.packActive) return "pack";
  if (flags?.binderActive) return "binder";
  if (flags?.achievementsActive) return "achievements";
  if (flags?.growthActive) return "growth";
  return null;
}

export function pageGuideReady(page, flags) {
  if (page === "card") return Boolean(flags?.cardRevealed);
  if (page === "dialog") return Boolean(flags?.dialogOpen);
  if (page === "home") return Boolean(flags?.homeActive) && !flags?.dialogOpen;
  if (page === "pack") return Boolean(flags?.packActive) && !flags?.dialogOpen;
  if (page === "binder") return Boolean(flags?.binderActive) && !flags?.dialogOpen;
  if (page === "achievements") return Boolean(flags?.achievementsActive) && !flags?.dialogOpen;
  if (page === "growth") return Boolean(flags?.growthActive) && !flags?.dialogOpen;
  return false;
}

export function firstVisible(selector, root) {
  if (!selector || !root?.querySelectorAll) return null;
  try {
    const nodes = [...root.querySelectorAll(selector)];
    const visible = nodes.find((node) => {
      const box = node.getBoundingClientRect?.() || { width: 0, height: 0 };
      return box.width > 0 && box.height > 0;
    });
    return visible || nodes[0] || null;
  } catch {
    return null;
  }
}

export function stepViewReady(stepId, flags) {
  if (stepId <= 1) return Boolean(flags.packActive || flags.cardRevealed || flags.homeActive);
  return Boolean(flags.binderActive || flags.dialogOpen);
}

export function advanceStepFromView(stepId, flags) {
  if (stepId < TIPS_STEPS.length && (flags.binderActive || flags.dialogOpen)) return stepId + 1;
  return stepId;
}

export function leftoverPackHint(text) {
  return /הקלף כבר שמור/.test(String(text || ""));
}

function viewportBox() {
  return {
    width: globalThis.innerWidth || 0,
    height: globalThis.innerHeight || 0,
    left: 0,
    top: 0,
  };
}

function boxOf(node) {
  const box = node.getBoundingClientRect();
  return { left: box.left, top: box.top, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
}

export function overlayFrame(node) {
  const box = node ? boxOf(node) : viewportBox();
  return {
    left: box.left,
    top: box.top,
    width: box.width || viewportBox().width,
    height: box.height || viewportBox().height,
  };
}

export function toFrame(box, frame) {
  if (!box) return box;
  const origin = frame || viewportBox();
  return {
    left: box.left - origin.left,
    top: box.top - origin.top,
    width: box.width,
    height: box.height,
    right: box.right - origin.left,
    bottom: box.bottom - origin.top,
  };
}

export function specToFrame(spec, frame) {
  if (!spec) return spec;
  const next = { ...spec, box: toFrame(spec.box, frame) };
  if ("cx" in spec) next.cx = spec.cx - (frame?.left || 0);
  if ("cy" in spec) next.cy = spec.cy - (frame?.top || 0);
  return next;
}

export function intersectBox(a, b) {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) return null;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export function unionBoxes(nodes, clipNode) {
  const clip = clipNode ? boxOf(clipNode) : null;
  const boxes = [];
  for (const node of nodes || []) {
    const raw = boxOf(node);
    if (raw.width <= 0 || raw.height <= 0) continue;
    const boxed = clip ? intersectBox(raw, clip) : raw;
    if (boxed) boxes.push(boxed);
  }
  if (!boxes.length) return clip;
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.right));
  const bottom = Math.max(...boxes.map((box) => box.bottom));
  return { left, top, width: right - left, height: bottom - top, right, bottom };
}

function specFromBox(box, pad = 8, radius = 14, padX) {
  return { kind: "round", box: inflate(box, pad, padX), radius };
}

function growSpec(spec, { minWidth, viewWidth } = {}) {
  if (!spec?.box || !minWidth || spec.box.width >= minWidth) return spec;
  const extra = minWidth - spec.box.width;
  const mid = (viewWidth || 0) / 2;
  const boxMid = spec.box.left + spec.box.width / 2;
  const box = { ...spec.box };
  if (boxMid <= mid) {
    box.right += extra;
    box.width += extra;
  } else {
    box.left -= extra;
    box.width += extra;
  }
  return { ...spec, box };
}

function clampSpecToView(spec, view, clipPad) {
  if (!spec?.box || !view) return spec;
  const pad = Number.isFinite(clipPad) ? clipPad : 8;
  const clip = {
    left: pad,
    top: pad,
    right: view.width - pad,
    bottom: view.height - pad,
    width: view.width - pad * 2,
    height: view.height - pad * 2,
  };
  const boxed = intersectBox(spec.box, clip);
  if (!boxed) return spec;
  const next = { ...spec, box: boxed };
  if (spec.kind === "circle") {
    next.cx = boxed.left + boxed.width / 2;
    next.cy = boxed.top + boxed.height / 2;
    next.radius = Math.min(spec.radius || 0, boxed.width / 2, boxed.height / 2);
  }
  return next;
}

function inflate(box, pad, padX) {
  const py = pad ?? 8;
  const px = padX ?? py;
  return {
    left: box.left - px,
    top: box.top - py,
    width: box.width + px * 2,
    height: box.height + py * 2,
    right: box.right + px,
    bottom: box.bottom + py,
  };
}

function overlaps(left, top, width, height, box) {
  return left < box.right && left + width > box.left && top < box.bottom && top + height > box.top;
}

function arrowBand(from, to, thickness) {
  const left = Math.min(from.left, to.left) - thickness;
  const top = Math.min(from.top, to.top) - thickness;
  const right = Math.max(from.right, to.right) + thickness;
  const bottom = Math.max(from.bottom, to.bottom) + thickness;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function roundedHole(box, radius) {
  const r = Math.min(radius, box.width / 2, box.height / 2);
  const { left: x, top: y, width: w, height: h } = box;
  return `M${x + r} ${y}h${w - r * 2}a${r} ${r} 0 0 1 ${r} ${r}v${h - r * 2}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - r * 2)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - r * 2)}a${r} ${r} 0 0 1 ${r} ${-r}z`;
}

function circleHole(cx, cy, radius) {
  return `M${cx - radius} ${cy}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0`;
}

function highlightSpec(node, pad = 8, padX) {
  const box = inflate(boxOf(node), pad, padX);
  const style = typeof getComputedStyle === "function" ? getComputedStyle(node) : null;
  const computed = Number.parseFloat(style?.borderTopLeftRadius || "0") || 0;
  const compact = Math.max(box.width, box.height) <= 72 && box.width / box.height < 1.35 && box.height / box.width < 1.35;
  const pillish = node.matches?.("#open-pack, #pack-action, .primary-action, .share-icon-button, .contained-tabs button, .filter-strip button, #open-advocacy, #open-feature-request, #open-bug-report")
    || computed >= Math.min(box.width, box.height) / 2 - 1;
  const cardish = node.matches?.("#dialog-card, .binder-shared-card, .kalpi-card, .today-docket, #earned-badge-rail, #earned-badge-list, #community-tabs, #community-sections, .bottom-nav, .work-card, .pack-plinth, .pr-pack, #rip-stage");
  if (compact || node.matches?.("button[data-nav]")) {
    const radius = Math.max(box.width, box.height) / 2 + 7;
    return { kind: "circle", box, cx: box.left + box.width / 2, cy: box.top + box.height / 2, radius };
  }
  if (pillish) {
    return { kind: "pill", box, radius: Math.min(box.width, box.height) / 2 };
  }
  return { kind: "round", box, radius: Math.max(computed, cardish ? 14 : 12) };
}

function holePath(spec) {
  if (spec.kind === "circle") return circleHole(spec.cx, spec.cy, spec.radius);
  return roundedHole(spec.box, spec.radius);
}

function svgEl(name, attrs, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text != null) node.textContent = String(text);
  return node;
}

export function calloutBadgePoint(hostBox, targetBox, side = "start", view = viewportBox()) {
  const pad = 14;
  const cy = targetBox.top + targetBox.height / 2;
  if (side === "end") {
    return { x: Math.max(pad, targetBox.left - 20), y: Math.max(pad, Math.min(cy, (view.height || cy) - pad)) };
  }
  if (side === "chip") {
    return {
      x: Math.min((view.width || targetBox.right) - pad, targetBox.right + 20),
      y: Math.max(pad, targetBox.top + targetBox.height / 2),
    };
  }
  return {
    x: Math.min((view.width || hostBox.right) - pad, Math.max(pad, hostBox.right - 11)),
    y: cy,
  };
}

function firstWithin(root, selector) {
  if (!root?.querySelectorAll || !selector) return null;
  try {
    const nodes = [...root.querySelectorAll(selector)];
    return nodes.find((node) => {
      const box = node.getBoundingClientRect?.() || { width: 0, height: 0 };
      return box.width > 0 && box.height > 0;
    }) || nodes[0] || null;
  } catch {
    return null;
  }
}

export function calloutStub(x, y, tx, ty, length = 16) {
  const dx = tx - x;
  const dy = ty - y;
  const dist = Math.hypot(dx, dy) || 1;
  const reach = Math.min(length, Math.max(0, dist - 8));
  return { x2: x + (dx / dist) * reach, y2: y + (dy / dist) * reach, reach };
}

export function drawCalloutMarks(svg, hostNode, callouts, frame, view = viewportBox()) {
  if (!svg || !hostNode || !callouts?.length) return [];
  const hostBox = boxOf(hostNode);
  const marks = [];
  for (const item of callouts) {
    const node = firstWithin(hostNode, item.sel);
    if (!node) continue;
    const target = boxOf(node);
    if (target.width <= 0 || target.height <= 0) continue;
    const point = calloutBadgePoint(hostBox, target, item.side || "start", view);
    const x = point.x - (frame?.left || 0);
    const y = point.y - (frame?.top || 0);
    const tx = target.left + target.width / 2 - (frame?.left || 0);
    const ty = target.top + target.height / 2 - (frame?.top || 0);
    const tip = calloutStub(x, y, tx, ty);
    if (tip.reach >= 6) {
      svg.append(svgEl("line", { class: "klafi-tips-callout-line", x1: x, y1: y, x2: tip.x2, y2: tip.y2 }));
    }
    svg.append(svgEl("circle", { class: "klafi-tips-callout-disk", cx: x, cy: y, r: 10 }));
    svg.append(svgEl("text", {
      class: "klafi-tips-callout-n",
      x,
      y: y + 0.5,
      "text-anchor": "middle",
      "dominant-baseline": "central",
    }, item.n));
    marks.push({ n: item.n, x, y, label: item.label });
  }
  return marks;
}

function drawRing(svg, spec) {
  if (spec.kind === "circle") {
    svg.append(svgEl("circle", { class: "klafi-tips-ring klafi-tips-ring-gold", cx: spec.cx, cy: spec.cy, r: spec.radius }));
    svg.append(svgEl("circle", { class: "klafi-tips-ring klafi-tips-ring-seal", cx: spec.cx, cy: spec.cy, r: Math.max(10, spec.radius - 4) }));
    return;
  }
  const { box, radius } = spec;
  svg.append(svgEl("rect", {
    class: "klafi-tips-ring klafi-tips-ring-gold",
    x: box.left, y: box.top, width: box.width, height: box.height, rx: radius, ry: radius,
  }));
  svg.append(svgEl("rect", {
    class: "klafi-tips-ring klafi-tips-ring-seal",
    x: box.left + 3.5, y: box.top + 3.5, width: Math.max(8, box.width - 7), height: Math.max(8, box.height - 7),
    rx: Math.max(6, radius - 3), ry: Math.max(6, radius - 3),
  }));
}

export function navReserve(doc, viewHeight) {
  const nav = doc?.querySelector?.(".top-nav-row") || doc?.querySelector?.(".bottom-nav");
  if (nav && !nav.hidden) {
    const box = nav.getBoundingClientRect?.();
    if (box && box.height > 0) {
      const vh = viewHeight || (typeof globalThis.innerHeight === "number" ? globalThis.innerHeight : 0);
      if (vh) return Math.max(52, Math.round(vh - box.top + 8));
    }
  }
  return 56;
}

export function placeCard(card, ring, to, prefer = "", view = viewportBox(), doc = globalThis.document) {
  const pad = 16;
  const width = card.offsetWidth || 280;
  const height = card.offsetHeight || 190;
  const vw = view.width;
  const vh = view.height;
  const floor = navReserve(doc, vh);
  const forbidden = [inflate(ring, 14)];
  if (to) {
    forbidden.push(inflate(to, 12));
    forbidden.push(arrowBand(ring, to, 26));
  }
  const nav = doc?.querySelector?.(".top-nav-row") || doc?.querySelector?.(".bottom-nav");
  const navBox = nav && !nav.hidden ? nav.getBoundingClientRect?.() : null;
  if (navBox && navBox.height > 0) {
    forbidden.push({
      left: navBox.left,
      top: navBox.top,
      right: navBox.right,
      bottom: navBox.bottom,
      width: navBox.width,
      height: navBox.height,
    });
  }
  const clamp = (left, top) => ({
    left: Math.max(pad, Math.min(left, vw - width - pad)),
    top: Math.max(pad, Math.min(top, vh - height - floor)),
  });
  if (prefer === "top") {
    const top = pad;
    const right = clamp(vw - width - pad, top);
    card.style.left = `${right.left}px`;
    card.style.top = `${top}px`;
    return;
  }
  const above = clamp(ring.left + (ring.width - width) / 2, ring.top - height - 18);
  const spots = [
    ...(prefer === "above" ? [above] : []),
    { left: vw - width - pad, top: pad },
    { left: pad, top: pad },
    { left: Math.max(pad, (vw - width) / 2), top: pad },
    { left: vw - width - pad, top: vh - height - pad },
    { left: pad, top: vh - height - pad },
    { left: Math.max(pad, (vw - width) / 2), top: vh - height - pad },
  ];
  const sitsAbove = ({ left, top }) => top + height <= ring.top + 2;
  const raw = (prefer === "above" ? spots.find((spot) => sitsAbove(spot) && !overlaps(spot.left, spot.top, width, height, forbidden[0])) : null)
    || spots.find(({ left, top }) => !forbidden.some((box) => overlaps(left, top, width, height, box)))
    || spots.find(({ left, top }) => !overlaps(left, top, width, height, forbidden[0]))
    || (prefer === "above" ? above : spots[0]);
  const fit = clamp(raw.left, raw.top);
  card.style.left = `${fit.left}px`;
  card.style.top = `${fit.top}px`;
}

function drawArrow(svg, fromSpec, toSpec) {
  const start = fromSpec.kind === "circle"
    ? { x: fromSpec.cx, y: fromSpec.cy }
    : { x: fromSpec.box.left + fromSpec.box.width / 2, y: fromSpec.box.top + fromSpec.box.height / 2 };
  const end = toSpec.kind === "circle"
    ? { x: toSpec.cx, y: toSpec.cy }
    : { x: toSpec.box.left + toSpec.box.width / 2, y: toSpec.box.top + toSpec.box.height / 2 };
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy) || 1;
  const fromR = fromSpec.kind === "circle" ? fromSpec.radius : Math.min(fromSpec.box.width, fromSpec.box.height) / 2;
  const toR = toSpec.kind === "circle" ? toSpec.radius : Math.min(toSpec.box.width, toSpec.box.height) / 2;
  const x1 = start.x + (dx / len) * (fromR + 6);
  const y1 = start.y + (dy / len) * (fromR + 6);
  const x2 = end.x - (dx / len) * (toR + 10);
  const y2 = end.y - (dy / len) * (toR + 10);
  const mx = (x1 + x2) / 2 + Math.max(-56, Math.min(56, -dy / len * 42));
  const my = (y1 + y2) / 2 + Math.max(-56, Math.min(56, dx / len * 42));
  svg.append(svgEl("path", {
    class: "klafi-tips-arrow",
    fill: "none",
    d: `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}`,
  }));
  const angle = Math.atan2(y2 - my, x2 - mx);
  const size = 11;
  svg.append(svgEl("polygon", {
    class: "klafi-tips-arrow-head",
    points: [
      `${x2},${y2}`,
      `${x2 - Math.cos(angle - 0.42) * size},${y2 - Math.sin(angle - 0.42) * size}`,
      `${x2 - Math.cos(angle + 0.42) * size},${y2 - Math.sin(angle + 0.42) * size}`,
    ].join(" "),
  }));
  svg.append(svgEl("circle", { class: "klafi-tips-dot", cx: x1, cy: y1, r: 4.5 }));
  svg.append(svgEl("circle", { class: "klafi-tips-dot", cx: x2, cy: y2, r: 3.5 }));
}

function readFlags(doc) {
  const dialog = doc.querySelector("#card-dialog");
  return {
    homeActive: Boolean(doc.querySelector("#home-view")?.classList.contains("active")),
    packActive: Boolean(doc.querySelector("#pack-view")?.classList.contains("active")),
    binderActive: Boolean(doc.querySelector("#binder-view")?.classList.contains("active")),
    achievementsActive: Boolean(doc.querySelector("#achievements-view")?.classList.contains("active")),
    growthActive: Boolean(doc.querySelector("#growth-view")?.classList.contains("active")),
    dialogOpen: Boolean(dialog?.open),
    cardRevealed: Boolean(
      (doc.querySelector("#pack-view")?.classList.contains("active")
        && doc.querySelector("#pack-view")?.querySelector(".walkout .kalpi-card.stage-portrait"))
      || (dialog?.open && doc.querySelector("#dialog-card")?.querySelector(".kalpi-card")),
    ),
    guestBinder: Boolean(doc.querySelector("#guest-binder-banner") && !doc.querySelector("#guest-binder-banner").hidden),
  };
}

export function attachKlafiTips(env = globalThis) {
  const doc = env.document;
  const overlay = doc.querySelector("#klafi-tips");
  const dim = doc.querySelector("#klafi-tips-dim");
  const marks = doc.querySelector("#klafi-tips-marks");
  const card = doc.querySelector("#klafi-tips-card");
  const title = doc.querySelector("#klafi-tips-title");
  const body = doc.querySelector("#klafi-tips-body");
  const stepLabel = doc.querySelector("#klafi-tips-step");
  const mute = doc.querySelector("#klafi-tips-mute");
  const nextBtn = doc.querySelector("#klafi-tips-next");
  const backBtn = doc.querySelector("#klafi-tips-back");
  const skipBtn = doc.querySelector("#klafi-tips-skip");
  const legend = doc.querySelector("#klafi-tips-legend");
  const replay = doc.querySelector("#replay-tips");
  const pageReplays = [...doc.querySelectorAll("[data-replay-tips]")];
  const packHint = doc.querySelector("#pack-hint");
  if (!overlay || !dim || !marks || !card) {
    return { sync() {}, maybeStart() {}, replay() {}, getState() { return { mode: null, started: false, step: 1, parked: false, page: null }; } };
  }

  const state = { mode: null, started: false, step: 1, parked: false, page: null, paintTries: 0, openedProfile: false };
  let drawTimer = 0;
  let settleTimer = 0;

  function flags() {
    return env.getFlags ? env.getFlags() : readFlags(doc);
  }

  function persistOff() {
    writeTipsPref("off", env);
    syncPackHint();
  }

  function persistOn() {
    writeTipsPref("on", env);
    syncPackHint();
  }

  function syncPackHint() {
    if (!packHint) return;
    const hide = leftoverPackHint(packHint.textContent) && readTipsPref(env) === "off";
    packHint.classList.toggle("visually-hidden", hide);
    packHint.classList.toggle("tips-covered", hide);
  }

  function host() {
    const dialog = doc.querySelector("#card-dialog");
    if (dialog?.open) return dialog;
    const step = currentSteps()[state.step - 1];
    const profile = doc.querySelector("#profile-dialog");
    if (step?.profilePanel && profile?.open) return profile;
    return doc.body;
  }

  function fillCoachBody(text) {
    body.replaceChildren();
    for (const part of String(text || "").split(/(\*\*[^*]+\*\*)/g)) {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        const raw = part.slice(2, -2);
        const strong = doc.createElement("strong");
        const starAt = raw.indexOf("★");
        if (starAt === -1) {
          strong.textContent = raw;
        } else {
          if (starAt > 0) strong.append(doc.createTextNode(raw.slice(0, starAt)));
          const icon = doc.createElement("b");
          icon.className = "tip-star";
          icon.setAttribute("aria-hidden", "true");
          icon.textContent = "★";
          strong.append(icon);
          const rest = raw.slice(starAt + 1);
          if (rest) strong.append(doc.createTextNode(rest));
          const spoken = doc.createElement("span");
          spoken.className = "visually-hidden";
          spoken.textContent = " כוכבים";
          strong.append(spoken);
        }
        body.append(strong);
      } else if (part) {
        body.append(doc.createTextNode(part));
      }
    }
  }

  function closeOpenedProfile() {
    if (!state.openedProfile) return;
    const dialog = doc.querySelector("#profile-dialog");
    if (dialog?.open) dialog.close();
    state.openedProfile = false;
  }

  function syncProfileStep(step) {
    const dialog = doc.querySelector("#profile-dialog");
    if (!dialog) return;
    if (!step?.profilePanel) {
      closeOpenedProfile();
      return;
    }
    if (!dialog.open) {
      doc.querySelector("#player-name")?.click();
      state.openedProfile = true;
    }
    if (!dialog.open && typeof dialog.showModal === "function") dialog.showModal();
    const tab = doc.querySelector(`[data-profile-panel="${step.profilePanel}"]`);
    if (tab && tab.getAttribute("aria-selected") !== "true") tab.click();
    doc.querySelector("#profile-name-input")?.blur();
    doc.querySelector(`#profile-panel-${step.profilePanel}`)?.scrollIntoView({ block: "center", inline: "nearest" });
  }

  function park() {
    state.parked = true;
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
  }

  function hideOverlay() {
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
  }

  function currentSteps() {
    if (state.mode === "pull") return TIPS_STEPS;
    return PAGE_GUIDES[state.page] || [];
  }

  function firstPaintTarget(selector) {
    const node = firstVisible(selector, doc);
    const box = node?.getBoundingClientRect?.() || { width: 0, height: 0 };
    return box.width > 0 && box.height > 0 ? node : null;
  }

  function seedMute(kind) {
    if (!mute) return;
    mute.checked = true;
    mute.dataset.seeded = kind;
  }

  function markPullPages() {
    for (const page of PULL_PAGES) markPageSeen(page, env);
  }

  function finish({ forceOff = false } = {}) {
    if (state.mode === "page" && state.page) {
      markPageSeen(state.page, env);
    } else if (state.mode === "pull") {
      markPullPages();
      if (forceOff || mute?.checked) persistOff();
      else persistOn();
    }
    closeOpenedProfile();
    state.mode = null;
    state.started = false;
    state.parked = false;
    state.page = null;
    state.scrolledStep = null;
    hideOverlay();
  }

  // The home page can be taller than the screen: bring each step's target up once, then leave scrolling to the player.
  function bringStepIntoView(step) {
    if (state.mode !== "page" || state.page !== "home" || state.scrolledStep === state.step) return;
    state.scrolledStep = state.step;
    const home = doc.querySelector("#home-view");
    const node = firstPaintTarget(step.ring);
    if (!home?.contains?.(node) || home.scrollHeight <= home.clientHeight + 1) return;
    node.scrollIntoView({ block: "center", inline: "nearest" });
  }

  function paint() {
    try {
    const steps = currentSteps();
    const step = steps[state.step - 1];
    const ready = state.mode === "pull"
      ? stepViewReady(state.step, flags())
      : pageGuideReady(state.page, flags());
    if (!step || !ready) {
      park();
      return;
    }
    syncProfileStep(step);
    const dest = host();
    if (dest && overlay.parentElement !== dest) dest.append(overlay);
    state.parked = false;
    overlay.hidden = false;
    overlay.setAttribute("aria-hidden", "false");
    title.textContent = step.title;
    fillCoachBody(step.body);
    card.classList.toggle("is-top", step.place === "top");
    if (legend) {
      if (step.callouts?.length && !step.hideLegend) {
        legend.hidden = false;
        legend.replaceChildren(...step.callouts.map((item) => {
          const row = doc.createElement("li");
          const mark = doc.createElement("b");
          mark.textContent = String(item.n);
          row.append(mark, doc.createTextNode(` ${item.label}`));
          return row;
        }));
      } else {
        legend.hidden = true;
        legend.replaceChildren();
      }
    }
    if (stepLabel) {
      stepLabel.setAttribute("dir", "ltr");
      stepLabel.textContent = `${state.step}/${steps.length}`;
    }
    nextBtn.textContent = state.step === steps.length ? "הבנתי" : "הבא";
    skipBtn.hidden = false;
    backBtn.hidden = state.step === 1;
    if (mute && mute.dataset.seeded !== state.mode) seedMute(state.mode);
    bringStepIntoView(step);
    const view = viewportBox();
    dim.setAttribute("viewBox", `0 0 ${view.width} ${view.height}`);
    dim.setAttribute("width", String(view.width));
    dim.setAttribute("height", String(view.height));
    marks.setAttribute("viewBox", `0 0 ${view.width} ${view.height}`);
    marks.setAttribute("width", String(view.width));
    marks.setAttribute("height", String(view.height));
    const frame = overlayFrame(dim);
    const vw = frame.width;
    const vh = frame.height;
    const unionNodes = step.ringUnion
      ? [...doc.querySelectorAll(step.ring)].filter((node) => {
        const box = node.getBoundingClientRect?.() || { width: 0, height: 0 };
        return box.width > 0 && box.height > 0;
      })
      : [];
    const clipNode = step.clip ? firstVisible(step.clip, doc) : null;
    const united = step.ringUnion ? unionBoxes(unionNodes, clipNode) : null;
    const ringNode = united
      ? unionNodes[0]
      : firstPaintTarget(step.ring) || firstPaintTarget(step.emptyRing) || firstVisible(step.ring, doc) || firstVisible(step.emptyRing, doc);
    if (!ringNode && !united) {
      park();
      if (state.mode === "page" && state.paintTries < 10) {
        state.paintTries += 1;
        env.setTimeout?.(() => { if (state.mode === "page") schedulePaint(); }, 180);
      }
      return;
    }
    state.paintTries = 0;
    const fromSpec = clampSpecToView(growSpec(specToFrame(united
      ? specFromBox(united, step.pad ?? 4, step.radius ?? 10, step.padX)
      : highlightSpec(ringNode, step.pad ?? 8, step.padX), frame), { minWidth: step.minWidth, viewWidth: vw }), { width: vw, height: vh }, step.clipPad);
    const toNode = step.arrowTo ? firstPaintTarget(step.arrowTo) : null;
    const toSpec = clampSpecToView(specToFrame(toNode && toNode !== ringNode ? highlightSpec(toNode, 6) : null, frame), { width: vw, height: vh });
    dim.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
    dim.setAttribute("width", String(vw));
    dim.setAttribute("height", String(vh));
    dim.replaceChildren();
    dim.append(svgEl("path", {
      "fill-rule": "evenodd",
      class: "klafi-tips-veil",
      d: `M0 0H${vw}V${vh}H0Z${holePath(fromSpec)}`,
    }));
    dim.append(svgEl("path", {
      "fill-rule": "evenodd",
      class: "klafi-tips-block",
      d: holePath(fromSpec),
    }));
    marks.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
    marks.setAttribute("width", String(vw));
    marks.setAttribute("height", String(vh));
    marks.replaceChildren();
    if (!fromSpec.markOnly) drawRing(marks, fromSpec);
    if (toSpec) {
      drawRing(marks, toSpec);
      drawArrow(marks, fromSpec, toSpec);
    }
    if (step.callouts?.length && ringNode) {
      drawCalloutMarks(marks, ringNode, step.callouts, frame, { width: vw, height: vh });
    }
    placeCard(card, fromSpec.box, toSpec?.box || null, step.place || "", { width: vw, height: vh, left: 0, top: 0 });
    queueMicrotask(() => nextBtn?.focus({ preventScroll: true }));
    if (viewHasEnterOffset()) {
      env.setTimeout?.(() => { if (state.started) schedulePaint(); }, 40);
    }
    } catch {
      park();
    }
  }

  function viewIsAnimating() {
    const view = doc.querySelector(".view.active");
    try {
      return Boolean(view?.getAnimations?.().some((anim) => anim.playState === "running"));
    } catch {
      return false;
    }
  }

  function viewHasEnterOffset() {
    const view = doc.querySelector(".view.active");
    if (!view || typeof getComputedStyle !== "function") return false;
    const transform = getComputedStyle(view).transform;
    if (!transform || transform === "none") return false;
    const matrix = transform.match(/matrix\(([^)]+)\)/);
    if (!matrix) return true;
    const ty = Number(matrix[1].split(",")[5]) || 0;
    return Math.abs(ty) > 0.5;
  }

  function schedulePaint() {
    cancelAnimationFrame(drawTimer);
    env.clearTimeout?.(settleTimer);
    if (viewIsAnimating()) {
      settleTimer = env.setTimeout?.(() => {
        if (state.started) schedulePaint();
      }, 40) || 0;
      return;
    }
    drawTimer = requestAnimationFrame(paint);
  }

  function startPage(page, step = 1) {
    const steps = PAGE_GUIDES[page] || [];
    state.mode = "page";
    state.started = true;
    state.page = page;
    state.step = Math.max(1, Math.min(step, steps.length || 1));
    state.parked = false;
    state.paintTries = 0;
    seedMute("page");
    schedulePaint();
    env.setTimeout?.(() => {
      if (state.mode === "page" && state.page === page && state.started) schedulePaint();
    }, 280);
  }

  function startPull(step = 1) {
    state.mode = "pull";
    state.started = true;
    state.page = null;
    state.step = Math.max(1, Math.min(step, TIPS_STEPS.length || 1));
    state.parked = false;
    state.paintTries = 0;
    seedMute("pull");
    schedulePaint();
  }

  function maybeStartPull() {
    if (state.mode) return;
    if (readTipsPref(env) === "off") return;
    const seen = readSeenPages(env);
    if (seen.pull || seen["*"]) return;
    if (!flags().cardRevealed) return;
    startPull();
  }

  function maybeStartPage() {
    if (state.mode === "pull") return;
    const pageFlags = flags();
    const page = activeGuidePage(pageFlags, readSeenPages(env));
    if (!shouldAutoOpenPage(readSeenPages(env), page, pageFlags)) return;
    startPage(page);
  }

  function sync() {
    syncPackHint();
    if (state.mode === "pull") {
      if (!state.started) return;
      state.step = advanceStepFromView(state.step, flags());
      if (stepViewReady(state.step, flags())) schedulePaint();
      else park();
      return;
    }
    if (state.mode === "page") {
      if (pageGuideReady(state.page, flags())) schedulePaint();
      else park();
      return;
    }
    maybeStartPage();
  }

  function maybeStart() {
    if (state.mode === "pull") return;
    maybeStartPage();
  }

  function replayTour() {
    persistOn();
    resetAllPageGuides(env);
    const page = activeGuidePage(flags()) || "home";
    if (PAGE_GUIDES[page]?.length) {
      startPage(page);
      return;
    }
    startPage("home");
  }

  function replayCurrentPage() {
    persistOn();
    const page = activeGuidePage(flags());
    unmarkPageSeen(page, env);
    if (page && PAGE_GUIDES[page]?.length) {
      startPage(page);
      return;
    }
    replayTour();
  }

  function goNext() {
    if (state.step >= currentSteps().length) {
      finish();
      return;
    }
    const next = state.step + 1;
    if (state.mode === "pull" && !stepViewReady(next, flags())) {
      return;
    }
    state.step = next;
    sync();
  }

  function goBack() {
    state.step = Math.max(1, state.step - 1);
    sync();
  }

  nextBtn?.addEventListener("click", goNext);
  backBtn?.addEventListener("click", goBack);
  skipBtn?.addEventListener("click", () => finish({ forceOff: true }));
  dim?.addEventListener("click", () => {
    if (state.mode === "page") goNext();
  });
  replay?.addEventListener("click", replayTour);
  pageReplays.forEach((button) => button.addEventListener("click", replayCurrentPage));
  window.addEventListener("resize", () => { if (state.started && !state.parked) schedulePaint(); });
  doc.addEventListener("scroll", () => { if (state.started && !state.parked) schedulePaint(); }, true);
  const dialog = doc.querySelector("#card-dialog");
  if (dialog) {
    const observer = new MutationObserver(() => sync());
    observer.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  }
  for (const id of ["home-view", "pack-view", "binder-view", "achievements-view", "growth-view"]) {
    const view = doc.querySelector(`#${id}`);
    if (!view) continue;
    new MutationObserver(() => sync()).observe(view, { attributes: true, attributeFilter: ["class"] });
    view.addEventListener("animationend", () => {
      if (state.started && !state.parked) schedulePaint();
    });
  }
  const ripStage = doc.querySelector("#rip-stage");
  if (ripStage) {
    new MutationObserver(() => {
      if (state.mode === "page" && (state.page === "pack" || state.page === "card")) sync();
      else if (!state.mode) maybeStartPage();
    }).observe(ripStage, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  }
  const binderGrid = doc.querySelector("#binder-grid");
  if (binderGrid) {
    const observer = new MutationObserver(() => {
      if (state.mode === "pull") sync();
      if (state.mode === "page" && state.page === "binder") sync();
    });
    observer.observe(binderGrid, { childList: true, subtree: true });
  }
  const binderFilters = doc.querySelector("#binder-filters");
  if (binderFilters) {
    new MutationObserver(() => { if (state.mode === "page" && state.page === "binder") sync(); })
      .observe(binderFilters, { childList: true, subtree: true });
  }
  const achievementGrid = doc.querySelector("#achievement-grid");
  if (achievementGrid) {
    new MutationObserver(() => { if (state.mode === "page" && state.page === "achievements") sync(); })
      .observe(achievementGrid, { childList: true, subtree: true });
  }
  const communityTabs = doc.querySelector("#community-tabs");
  if (communityTabs) {
    new MutationObserver(() => { if (state.mode === "page" && state.page === "growth") sync(); })
      .observe(communityTabs, { attributes: true, subtree: true, attributeFilter: ["class", "aria-selected"] });
  }

  return {
    sync,
    maybeStart,
    replay: replayTour,
    replayPage: replayCurrentPage,
    openPage: startPage,
    getState() { return { ...state }; },
  };
}
