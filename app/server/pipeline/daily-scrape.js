import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SOURCES_PATH = path.join(here, "sources.json");

export function normalizeSourceUrl(raw) {
  try {
    const parsed = new URL(String(raw || "").trim());
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref|source|share)/i.test(key)) parsed.searchParams.delete(key);
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "") || "/";
    parsed.pathname = cleanPath;
    return parsed.toString();
  } catch {
    return String(raw || "").trim();
  }
}

export function normalizeQuoteFingerprint(text) {
  return String(text || "")
    .replace(/["'״׳„“”.,!?;:\-–—()[\]{}]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function decodeXmlEntities(text) {
  return String(text || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&amp;/g, "&");
}

function readTag(block, tagName) {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const match = re.exec(block);
  return match ? decodeXmlEntities(match[1]).trim() : "";
}

/** News-search feeds (Bing) wrap each article in a redirect; keep the publisher's own URL. */
export function unwrapNewsSearchLink(link) {
  try {
    const parsed = new URL(link);
    const target = parsed.searchParams.get("url");
    if (/(^|\.)bing\.com$/i.test(parsed.hostname) && /^https?:\/\//i.test(target || "")) return target;
  } catch {
    // not an absolute URL; leave it to normalizeSourceUrl
  }
  return link;
}

export function parseRssItems(xml, maxItems = 10) {
  const items = [];
  const raw = String(xml || "");
  const itemRe = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = itemRe.exec(raw)) && items.length < maxItems) {
    const block = match[2];
    const title = readTag(block, "title");
    let link = readTag(block, "link");
    if (!link) {
      const hrefMatch = /<link[^>]+href=["']([^"']+)["']/i.exec(block);
      if (hrefMatch) link = decodeXmlEntities(hrefMatch[1]).trim();
    }
    const description = stripHtml(readTag(block, "description") || readTag(block, "summary") || "");
    const pubDate = readTag(block, "pubDate") || readTag(block, "published") || readTag(block, "updated") || "";
    if (title && link) {
      items.push({
        title: stripHtml(title),
        link: normalizeSourceUrl(unwrapNewsSearchLink(link)),
        description,
        publishedAt: pubDate && Number.isFinite(Date.parse(pubDate)) ? new Date(pubDate).toISOString() : null,
      });
    }
  }
  return items;
}

export function stripHtml(html) {
  return String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&[a-z]+;|&#x?[0-9a-f]+;/gi, (entity) => decodeXmlEntities(entity))
    .replace(/\s+/g, " ")
    .trim();
}

export function computeCoverageScore({ speakerNameHe, partyId, existingCards = [] }) {
  const normSpeaker = normalizeQuoteFingerprint(speakerNameHe);
  let speakerCount = 0;
  let partyCount = 0;
  for (const card of existingCards) {
    if (card.eventOnly) continue;
    if (normSpeaker && normalizeQuoteFingerprint(card.titleHe || card.hebrewTitle || card.title) === normSpeaker) {
      speakerCount += 1;
    }
    if (partyId && card.set === partyId) {
      partyCount += 1;
    }
  }
  // Prioritize speakers with 0-1 cards and underrepresented parties (#185, #186)
  const speakerBoost = speakerCount === 0 ? 60 : speakerCount === 1 ? 35 : Math.max(5, 25 - speakerCount * 5);
  const partyBoost = partyCount === 0 ? 40 : Math.max(4, 36 - partyCount * 2);
  return Math.round(speakerBoost + partyBoost);
}

function buildRosterContext(studioContent = {}) {
  const parties = (studioContent?.parties || []).map((p) => `${p.id}: ${p.displayNameHe}`).join(", ");
  // The ONLY people a scraped quote may be attributed to: Klafi's candidate
  // roster (id · Hebrew name · party). The prompt lists the compact set
  // (elected MKs + party leaders); the server validates against the full list.
  const listed = studioContent?.promptMembers || studioContent?.members || [];
  const members = listed
    .map((m) => `${m.id} · ${m.nameHe} (${m.partyId}${m.rank ? `, מקום ${m.rank}${m.elected ? ", נבחר/ה" : ""}` : ""})`)
    .join("\n");
  return { parties, members };
}

const NAME_PREFIX_TOKENS = new Set(["חכ", "חהכ", "שר", "השר", "יור", "ראש", "הממשלה", "רהמ", "מר", "גב", "ד״ר", "דר", "אלוף", "רב", "אלוף"]);

export function normalizeSpeakerName(name) {
  const tokens = normalizeQuoteFingerprint(String(name || "").replace(/[-–־]/g, " ")).split(" ").filter(Boolean);
  while (tokens.length > 1 && NAME_PREFIX_TOKENS.has(tokens[0])) tokens.shift();
  return tokens.join(" ");
}

function memberSurname(member) {
  const tokens = normalizeSpeakerName(member?.nameHe).split(" ").filter(Boolean);
  return tokens.length ? tokens[tokens.length - 1] : "";
}

// Full vs. defective Hebrew spelling (בועז ~ בעז).
const defective = (token) => (token.length >= 3 ? token.replace(/ו/g, "") : token);

function tokenSetsMatch(aTokens, bTokens, { subset = false } = {}) {
  if (!aTokens.length) return false;
  if (subset ? aTokens.length > bTokens.length : aTokens.length !== bTokens.length) return false;
  const rest = [...bTokens];
  for (const token of aTokens) {
    // Exact token, or a diminutive/prefix form of it (גד ~ גדי).
    const idx = rest.findIndex((x) => x === token
      || (token.length >= 2 && x.startsWith(token))
      || (x.length >= 2 && token.startsWith(x))
      || (token.length >= 3 && defective(x) === defective(token)));
    if (idx < 0) return false;
    rest.splice(idx, 1);
  }
  return true;
}

export function findRosterMember(quote, members = []) {
  if (!Array.isArray(members) || !members.length) return null;
  const byId = members.find((m) => quote?.memberId && m.id === quote.memberId);
  if (byId) return byId;
  const speaker = normalizeSpeakerName(quote?.speakerNameHe);
  if (!speaker) return null;
  const exact = members.find((m) => normalizeSpeakerName(m.nameHe) === speaker);
  if (exact) return exact;
  // CEC names are surname-first ("איזנקוט גד"), articles write given-first
  // ("גדי איזנקוט") — compare token sets, order-free.
  const speakerTokens = speaker.split(" ").filter(Boolean);
  const tokenMatch = members.find((m) => tokenSetsMatch(
    speakerTokens,
    normalizeSpeakerName(m.nameHe).split(" ").filter(Boolean),
  ));
  if (tokenMatch) return tokenMatch;
  // CEC names often carry middle names ("דיכטר אברהם משה") — accept a
  // two-plus-token subset only when it points at exactly one candidate.
  if (speakerTokens.length >= 2) {
    const subsetMatches = members.filter((m) => tokenSetsMatch(
      speakerTokens,
      normalizeSpeakerName(m.nameHe).split(" ").filter(Boolean),
      { subset: true },
    ));
    if (subsetMatches.length === 1) return subsetMatches[0];
  }
  const contains = members.filter((m) => {
    const name = normalizeSpeakerName(m.nameHe);
    return name && (speaker.includes(name) || name.includes(speaker));
  });
  if (contains.length === 1) return contains[0];
  // A single name token (e.g. a bare surname) is accepted only when unique.
  if (speakerTokens.length === 1) {
    const tokenMatches = members.filter((m) => normalizeSpeakerName(m.nameHe).split(" ").includes(speaker));
    if (tokenMatches.length === 1) return tokenMatches[0];
  }
  return null;
}

/**
 * Attribution gate. Who said the quote is the model's reading of the article
 * (it sees the full context — "לדברי…", "השיב…", who is being interviewed),
 * so there is deliberately NO name-proximity heuristic here. The server only
 * enforces the two things that must never slip through:
 * 1. The speaker must be a member of Klafi's roster — off-roster people
 *    (businessmen, commentators, other politicians) are dropped, and the
 *    name/party are taken canonically from the roster.
 * 2. The quote must appear word-for-word in the article text (no invented lines).
 * Step 1 in Studio2 remains the human verification of the model's attribution.
 * Returns the canonical roster member, or null when a check fails.
 */
export function resolveRosterQuote({ quote, article, members = [] } = {}) {
  const member = findRosterMember(quote, members);
  if (!member) return null;
  const articleText = normalizeQuoteFingerprint(
    `${article?.title || ""} ${article?.description || ""} ${article?.body || ""}`,
  );
  if (!articleText) return null;
  const verbatim = [quote?.originalText, quote?.displayText]
    .map((t) => normalizeQuoteFingerprint(t))
    .find((t) => t.length >= 8 && articleText.includes(t));
  if (!verbatim) return null;
  return member;
}

function extractionPrompt({ article, roster }) {
  return `אתה עורך תוכן של משחק קלפים פוליטי ישראלי ("קלפי").
המשימה, בשני צעדים:
צעד א׳: בדוק אם בכתבה יש ציטוט ישיר של אחד/אחת מהאנשים שברשימת המועמדים של קלפי (ורק מהם).
צעד ב׳: אם כן — חלץ את הציטוט, ציין מי מהרשימה אמר אותו, והצע סצנת איור לקלף.

רשימת המועמדים היחידה שמותר לייחס לה ציטוטים (memberId · שם · מפלגה):
${roster.members || "(הרשימה ריקה — החזר quotes ריק)"}

כללי ברזל:
1. מותר להחזיר ציטוט רק אם הדובר/ת מופיע/ה ברשימה למעלה. ציטוט של איש עסקים, פרשן, עיתונאי או פוליטיקאי שאינו ברשימה — מתעלמים ממנו לגמרי, גם אם הוא מעניין.
2. memberId חייב להיות מזהה מדויק מהרשימה, ו-speakerNameHe חייב להיות השם העברי המדויק כפי שהוא ברשימה. אל תמציא שמות ואל תשנה שיוך מפלגתי.
3. אסור להמציא או לנסח מחדש ציטוט. originalText חייב להיות העתקה מילה-במילה מתוך טקסט הכתבה. displayText הוא הציטוט כפי שיודפס על הקלף (עד 110 תווים). אם יש קיצור קל סמן quoteStatus: "shortened", אם הציטוט שנוי במחלוקת/מוכחש סמן "disputed", אחרת "exact".
4. evidenceHe: העתק מהכתבה את הביטוי שמייחס את הציטוט לדובר (למשל: "אמר גדי איזנקוט" או "לדברי נתניהו"). אם אין בכתבה ייחוס ברור של הציטוט לאדם מהרשימה — אל תחזיר את הציטוט.
5. כתוב contextHe בעברית ניטרלית (1-2 משפטים: מתי ואיפה נאמר). ציטוטים מראיונות בטלוויזיה וברדיו, מאולפנים, מנאומים, מעימותים ומפוסטים/ציוצים שווים בדיוק כמו ציטוטים ממליאת הכנסת — אם נאמר בראיון, ציין באיזו תוכנית/ערוץ.
5א. אם יש בכתבה כמה ציטוטים חדים של אנשים מהרשימה — החזר עד 3, כל אחד כפריט נפרד.
6. כתוב suggestedScene באנגלית (1 משפט קצר המתאר סצנה סאטירית-עיתונאית לאיור הקלף של הדובר מהרשימה, ללא טקסט בתמונה).
7. אל תציע דרגת נדירות (rarity) — היא תיקבע בשלב מאוחר יותר, לא כאן.
8. אם אין בכתבה ציטוט ישיר של אדם מהרשימה — החזר {"quotes": []}.

החזר JSON תקני בלבד במבנה:
{"quotes":[{"memberId":"","speakerNameHe":"","originalText":"","displayText":"","quoteStatus":"exact","evidenceHe":"","contextHe":"","rationaleHe":"","suggestedScene":""}]}

מקור: ${article.publisher}
כותרת: ${article.title}
קישור: ${article.link}
טקסט:
${String(article.body || article.description || "").slice(0, 5000)}`;
}

function parseJsonObjectFromText(text) {
  const raw = String(text || "").trim();
  if (!raw) return { quotes: [] };
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        return { quotes: [] };
      }
    }
    return { quotes: [] };
  }
}

export async function extractQuotesWithLlm({
  article,
  studioContent,
  fetchImpl = fetch,
  env = process.env,
  allowHeuristicFallback = false,
}) {
  const roster = buildRosterContext(studioContent);
  const prompt = extractionPrompt({ article, roster });

  // 1. Gemini API
  if (env.GEMINI_API_KEY) {
    const model = env.QUOTE_LLM_MODEL || "gemini-2.5-flash";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
    });
    if (!response.ok) throw new Error(`GEMINI_HTTP_${response.status}`);
    const payload = await response.json();
    const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = parseJsonObjectFromText(text);
    return Array.isArray(parsed.quotes) ? parsed.quotes : [];
  }

  // 2. OpenAI / AI Gateway compatible API
  if (env.OPENAI_API_KEY || env.AI_GATEWAY_API_KEY) {
    const apiKey = env.OPENAI_API_KEY || env.AI_GATEWAY_API_KEY;
    const baseUrl = env.OPENAI_BASE_URL || (env.AI_GATEWAY_API_KEY && !env.OPENAI_API_KEY
      ? "https://ai-gateway.vercel.sh/v1"
      : "https://api.openai.com/v1");
    const model = env.QUOTE_LLM_MODEL || "gpt-4o-mini";
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You extract verbatim Hebrew political quotes as strict JSON." },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!response.ok) throw new Error(`OPENAI_HTTP_${response.status}`);
    const payload = await response.json();
    const text = payload?.choices?.[0]?.message?.content || "";
    const parsed = parseJsonObjectFromText(text);
    return Array.isArray(parsed.quotes) ? parsed.quotes : [];
  }

  // 3. Anthropic Claude API
  if (env.ANTHROPIC_API_KEY) {
    const model = env.QUOTE_LLM_MODEL || "claude-3-5-haiku-latest";
    const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1500,
        temperature: 0.1,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!response.ok) throw new Error(`ANTHROPIC_HTTP_${response.status}`);
    const payload = await response.json();
    const text = payload?.content?.[0]?.text || "";
    const parsed = parseJsonObjectFromText(text);
    return Array.isArray(parsed.quotes) ? parsed.quotes : [];
  }

  if (!allowHeuristicFallback) {
    throw new Error("NO_LLM_API_KEY_CONFIGURED");
  }

  // Heuristic fallback for local dev / dry-runs without API keys.
  // STRICT pairing: a quoted phrase is attributed to a roster member ONLY when
  // that member's name/surname appears right next to the quote in the article.
  // (The old "first quote in the article + first member mentioned anywhere"
  // pairing is exactly how a businessman's line got attributed to Eisenkot.)
  const fullText = `${article.title}. ${article.description || ""} ${article.body || ""}`;
  const members = studioContent?.members || [];
  const quoteRe = /[״"“]([^״"”]{12,115})[״"”]/g;
  let match;
  while ((match = quoteRe.exec(fullText))) {
    const windowText = fullText.slice(Math.max(0, match.index - 220), match.index + match[0].length + 140);
    const member = members.find((m) => {
      if (!m.nameHe) return false;
      if (windowText.includes(m.nameHe)) return true;
      // Roster names may be CEC surname-first while articles write given-first:
      // require both the first and last name tokens near the quote.
      const tokens = m.nameHe.trim().split(/\s+/).filter((t) => t.length >= 2);
      return tokens.length >= 2
        && windowText.includes(tokens[0])
        && windowText.includes(tokens[tokens.length - 1]);
    });
    if (!member) continue;
    return [{
      memberId: member.id,
      speakerNameHe: member.nameHe,
      originalText: match[1].trim(),
      displayText: match[1].trim(),
      quoteStatus: "exact",
      evidenceHe: `שם הדובר מופיע בצמוד לציטוט בכתבה (זיהוי היוריסטי ללא LLM)`,
      contextHe: `${article.publisher}: ${article.title}`.slice(0, 200),
      rationaleHe: "זוהה אוטומטית מהכתבה (מצב טיוטה ללא מפתח LLM).",
      suggestedScene: "Editorial illustration of an Israeli parliament debate moment on warm parchment.",
    }];
  }
  return [];
}

const INTERVIEW_HINT = /ראיון|בראיון|התראיין|באולפן|בשיחה עם|אמר ל|הגיב|תקף|ציוץ|בפוסט|נאום/;

/**
 * Pick the articles worth an LLM call. Every source gets turns (round-robin), so
 * TV/radio feeds aren't starved by whichever outlets are listed first; within a
 * source, articles that name a roster member or read like an interview go first.
 */
export function selectArticlesToScan(perSource = [], { maxArticles = 32, members = [] } = {}) {
  const nameTokens = members.flatMap((m) => {
    const tokens = String(m?.nameHe || "").replace(/[-־]/g, " ").split(/\s+/).filter((t) => t.length >= 3);
    return tokens.length ? [tokens[0], tokens[tokens.length - 1]] : [];
  });
  const score = (item) => {
    const head = `${item.title || ""} ${item.description || ""}`;
    return (nameTokens.some((t) => head.includes(t)) ? 2 : 0)
      + (INTERVIEW_HINT.test(head) ? 1 : 0)
      + (/[״"“”]/.test(item.title || "") ? 1 : 0);
  };
  const queues = perSource.map((items) => items
    .map((item, index) => ({ item, index, s: score(item) }))
    .sort((a, b) => b.s - a.s || a.index - b.index));
  const seen = new Set();
  const picked = [];
  for (const minScore of [1, 0]) {
    let progressed = true;
    while (picked.length < maxArticles && progressed) {
      progressed = false;
      for (const queue of queues) {
        const next = queue.find((entry) => entry.s >= minScore && !seen.has(entry.item.link));
        if (!next) continue;
        seen.add(next.item.link);
        picked.push(next.item);
        progressed = true;
        if (picked.length >= maxArticles) break;
      }
    }
  }
  return picked;
}

export async function loadDefaultSources() {
  const raw = JSON.parse(await readFile(DEFAULT_SOURCES_PATH, "utf8"));
  return (raw.sources || []).filter((s) => s.enabled !== false);
}

export async function runDailyScrape({
  store,
  allCards = [],
  studioContent = {},
  sources = null,
  fetchImpl = fetch,
  env = process.env,
  maxArticles = 32,
  concurrency = 4,
  budgetMs = 45000,
  maxAgeDays = 10,
  fetchArticleBodies = true,
  allowHeuristicFallback = false,
} = {}) {
  const startedAt = new Date().toISOString();
  const activeSources = sources || await loadDefaultSources();
  const existingCandidates = await store.listQuoteCandidates({ limit: 500 });
  const knownUrls = new Set(existingCandidates.map((c) => normalizeSourceUrl(c.sourceUrl)));
  const knownFingerprints = new Set([
    ...existingCandidates.map((c) => normalizeQuoteFingerprint(c.displayText)),
    ...allCards.map((c) => normalizeQuoteFingerprint(c.walkout?.text)),
  ].filter(Boolean));

  const errors = [];
  let sourcesFetched = 0;
  let articlesScanned = 0;
  let duplicatesSkipped = 0;
  let unverifiedSkipped = 0;
  const deadline = Date.now() + (Number(env.SCRAPE_BUDGET_MS) || budgetMs);
  const headers = { "user-agent": "KlafiBot/1.0 (+https://klafi.co.il)" };
  const timeoutSignal = (ms) => (typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(ms) : undefined);

  const perSource = await Promise.all(activeSources.filter((s) => s?.rssUrl).map(async (source) => {
    try {
      const response = await fetchImpl(source.rssUrl, { headers, signal: timeoutSignal(10000) });
      if (!response.ok) {
        errors.push({ source: source.id, error: `HTTP_${response.status}` });
        return [];
      }
      const xml = await response.text();
      sourcesFetched += 1;
      const fresh = [];
      for (const item of parseRssItems(xml, source.maxItems || 8)) {
        if (item.publishedAt && Date.now() - Date.parse(item.publishedAt) > maxAgeDays * 86400000) continue;
        if (knownUrls.has(item.link)) {
          duplicatesSkipped += 1;
          continue;
        }
        fresh.push({ ...item, publisher: source.publisher || source.id });
      }
      return fresh;
    } catch (error) {
      errors.push({ source: source.id, error: String(error?.message || error) });
      return [];
    }
  }));

  const rosterMembers = studioContent?.members || [];
  const toScan = selectArticlesToScan(perSource, { maxArticles, members: rosterMembers });
  const newCandidates = [];

  async function extractFromArticle(article) {
    let body = article.description || "";
    if (fetchArticleBodies && body.length < 400) {
      try {
        const res = await fetchImpl(article.link, { headers, signal: timeoutSignal(10000) });
        if (res.ok) {
          const stripped = stripHtml(await res.text());
          if (stripped.length > body.length) body = stripped;
        }
      } catch {
        // Non-fatal: fall back to RSS title + description
      }
    }
    const extracted = await extractQuotesWithLlm({
      article: { ...article, body },
      studioContent,
      fetchImpl,
      env,
      allowHeuristicFallback,
    });
    return { article, body, extracted };
  }

  const results = [];
  let stop = false;
  for (let i = 0; i < toScan.length && !stop; i += concurrency) {
    if (Date.now() > deadline) {
      errors.push({ error: `BUDGET_EXHAUSTED_AFTER_${articlesScanned}_ARTICLES` });
      break;
    }
    const chunk = toScan.slice(i, i + concurrency);
    articlesScanned += chunk.length;
    const settled = await Promise.allSettled(chunk.map(extractFromArticle));
    settled.forEach((outcome, k) => {
      if (outcome.status === "fulfilled") {
        results.push(outcome.value);
        return;
      }
      const message = String(outcome.reason?.message || outcome.reason);
      errors.push({ article: chunk[k].link, error: message });
      if (message === "NO_LLM_API_KEY_CONFIGURED") stop = true;
    });
  }

  for (const { article, body, extracted } of results) {
    for (const quote of extracted) {
      const displayText = String(quote?.displayText || quote?.originalText || "").trim();
      if (!displayText) continue;
      // Attribution gate: roster-only speaker + verbatim quote + the speaker's
      // name next to the quote in the article. Anything else never reaches Step 1.
      const member = resolveRosterQuote({
        quote,
        article: { ...article, body },
        members: rosterMembers,
      });
      if (!member) {
        unverifiedSkipped += 1;
        continue;
      }
      const fp = normalizeQuoteFingerprint(displayText);
      if (!fp || knownFingerprints.has(fp)) {
        duplicatesSkipped += 1;
        continue;
      }
      knownFingerprints.add(fp);
      const sourceUrl = article.link;
      const evidence = String(quote.evidenceHe || "").trim();
      newCandidates.push({
        sourceUrl,
        publisher: article.publisher,
        publishedAt: article.publishedAt,
        // Speaker identity is canonical from the roster, never the LLM's guess.
        speakerNameHe: member.nameHe,
        speakerNameEn: member.nameEn || "",
        partyId: member.partyId || "",
        originalText: String(quote.originalText || displayText).trim(),
        displayText: displayText.slice(0, 140),
        quoteStatus: ["exact", "shortened", "disputed"].includes(quote.quoteStatus) ? quote.quoteStatus : "exact",
        contextHe: String(quote.contextHe || "").trim(),
        rationaleHe: [
          evidence ? `יוחס לפי הכתבה: ״${evidence}״` : `יוחס לפי שם הדובר בצמוד לציטוט בכתבה`,
          String(quote.rationaleHe || "").trim(),
        ].filter(Boolean).join(" · "),
        suggestedScene: String(quote.suggestedScene || "").trim(),
        coverageScore: computeCoverageScore({
          speakerNameHe: member.nameHe,
          partyId: member.partyId || "",
          existingCards: allCards,
        }),
        status: "pending",
      });
    }
  }

  const upsert = newCandidates.length
    ? await store.upsertQuoteCandidates(newCandidates)
    : { inserted: 0, skipped: 0 };

  const run = await store.recordScrapeRun({
    startedAt,
    finishedAt: new Date().toISOString(),
    sourcesFetched,
    articlesScanned,
    candidatesInserted: upsert.inserted,
    duplicatesSkipped: duplicatesSkipped + upsert.skipped,
    errors,
  });

  return {
    run,
    inserted: upsert.inserted,
    duplicatesSkipped: duplicatesSkipped + upsert.skipped,
    unverifiedSkipped,
    errors,
  };
}
