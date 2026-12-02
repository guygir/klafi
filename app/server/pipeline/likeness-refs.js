/**
 * Likeness references: recent, real photos of the card's politician, found
 * online and attached to the image request so the drawing keeps their face.
 *
 * 1. Candidate photos = the lead image (og:image / twitter:image) of
 *    - the quote's own source article, and
 *    - the latest news articles about the person (Bing News RSS search), with
 *    - Wikimedia Commons as an older fallback.
 * 2. With a Gemini key, one vision call keeps only the photos that show the
 *    same single main person (drops group shots, interviewers, logos) and
 *    writes a caricaturist's description of the face — photos alone tend to
 *    drift toward a generic face; naming the features holds the likeness.
 *    Without a key at most two photos are kept, marked unverified.
 */

const BROWSER_HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,image/avif,image/webp,image/jpeg,image/png,*/*;q=0.8",
  "accept-language": "he-IL,he;q=0.9,en;q=0.8",
};
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MIN_IMAGE_BYTES = 12 * 1024;

function decodeAttr(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#x27;|&#39;/g, "'")
    .trim();
}

/** og:image / twitter:image of an article page, resolved to an absolute URL. */
export function extractLeadImageUrl(html, pageUrl) {
  const text = String(html || "");
  const patterns = [
    /<meta[^>]+(?:property|name)=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:image["']/i,
    /<meta[^>]+(?:property|name)=["']twitter:image(?::src)?["'][^>]*content=["']([^"']+)["']/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    try {
      return new URL(decodeAttr(match[1]), pageUrl).toString();
    } catch {
      // ignore malformed URL
    }
  }
  return null;
}

/**
 * Article links from a Bing News RSS search (unwraps Bing's click-redirect).
 * Only recent items that name the person in the headline or summary — an old
 * or passing mention often carries someone else's photo.
 */
export function parseNewsSearchLinks(xml, maxItems = 6, { mustMention = "", maxAgeDays = 90, nowMs = Date.now() } = {}) {
  const links = [];
  for (const block of String(xml || "").split(/<item>/i).slice(1)) {
    const raw = /<link>([\s\S]*?)<\/link>/i.exec(block)?.[1];
    if (!raw) continue;
    const pubDate = Date.parse(/<pubDate>([\s\S]*?)<\/pubDate>/i.exec(block)?.[1] || "");
    if (Number.isFinite(pubDate) && nowMs - pubDate > maxAgeDays * 86400000) continue;
    if (mustMention) {
      const heading = decodeAttr(`${/<title>([\s\S]*?)<\/title>/i.exec(block)?.[1] || ""} ${/<description>([\s\S]*?)<\/description>/i.exec(block)?.[1] || ""}`);
      if (!heading.includes(mustMention)) continue;
    }
    let link = decodeAttr(raw.replace(/<!\[CDATA\[|\]\]>/g, ""));
    try {
      const parsed = new URL(link);
      const target = parsed.searchParams.get("url");
      if (/bing\.com$/i.test(parsed.hostname) && target) link = target;
    } catch {
      continue;
    }
    if (!links.includes(link)) links.push(link);
    if (links.length >= maxItems) break;
  }
  return links;
}

// Wikimedia rate-limits generic browser agents; it asks for a descriptive one.
const WIKIMEDIA_HEADERS = { "user-agent": "KlafiStudio/1.0 (likeness references for editorial caricature; https://klafi.app)" };

async function fetchText(url, fetchImpl, timeoutMs = 8000, headers = BROWSER_HEADERS) {
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP_${response.status}`);
  return response.text();
}

async function fetchImage(url, fetchImpl, timeoutMs = 8000) {
  const headers = /wikimedia\.org/i.test(url) ? WIKIMEDIA_HEADERS : BROWSER_HEADERS;
  const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP_${response.status}`);
  const mimeType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!/^image\/(jpeg|jpg|png|webp)$/.test(mimeType)) throw new Error("NOT_AN_IMAGE");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < MIN_IMAGE_BYTES || bytes.length > MAX_IMAGE_BYTES) throw new Error("IMAGE_SIZE_OUT_OF_RANGE");
  return { bytes, mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType };
}

async function commonsImageUrls(nameEn, fetchImpl, max = 2) {
  if (!nameEn) return [];
  const api = new URL("https://commons.wikimedia.org/w/api.php");
  api.search = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: `${nameEn} filetype:bitmap`,
    gsrlimit: String(max),
    prop: "imageinfo",
    iiprop: "url",
    iiurlwidth: "800",
  }).toString();
  const payload = JSON.parse(await fetchText(api.toString(), fetchImpl, 8000, WIKIMEDIA_HEADERS));
  return Object.values(payload?.query?.pages || {})
    .map((page) => page?.imageinfo?.[0]?.thumburl || page?.imageinfo?.[0]?.url)
    .filter(Boolean);
}

/**
 * One vision call over all candidates: which photos show the same single
 * main person, i.e. the politician the articles are about.
 */
export async function selectConsistentPhotos({ candidates, nameHe, nameEn, fetchImpl = fetch, env = process.env }) {
  if (!env.GEMINI_API_KEY || !candidates.length) return null;
  const model = env.LIKENESS_VERIFY_MODEL || "gemini-2.5-flash";
  const subject = [nameEn, nameHe].filter(Boolean).join(" / ");
  const parts = [
    {
      text: [
        `These ${candidates.length} photos (numbered from 0 in order) are lead images of news articles about the Israeli politician ${subject}.`,
        "Some may show someone else (an interviewer, a different politician), a group, a logo or a graphic.",
        "Return the indices of the photos in which one person is clearly the main subject AND that person is the same individual who appears most consistently across the set (the politician).",
        "Exclude group shots where the face is small, other people, graphics and logos.",
        "Then, from the kept photos, write faceDescription: 60-90 English words describing that person's distinctive facial features for a caricaturist (face shape, hairline and hair, brows, eyes and lids, nose, mouth and lips, beard or facial hair incl. grey patches, apparent age, accessories such as a kippah or glasses, typical expression). Features only, no name, no clothing.",
        "Answer with JSON only: {\"keep\":[indices],\"faceDescription\":\"...\",\"notes\":\"short reason\"}",
      ].join(" "),
    },
    ...candidates.map((c) => ({ inlineData: { mimeType: c.mimeType, data: c.bytes.toString("base64") } })),
  ];
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`LIKENESS_VERIFY_HTTP_${response.status}`);
  const payload = await response.json();
  const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "{}";
  const parsed = JSON.parse(text) || {};
  return {
    keep: Array.isArray(parsed.keep)
      ? parsed.keep.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < candidates.length)
      : [],
    faceDescription: String(parsed.faceDescription || "").trim().slice(0, 900),
  };
}

export async function findLikenessReferences({
  nameHe,
  nameEn,
  sourceUrl = null,
  max = 3,
  fetchImpl = fetch,
  env = process.env,
} = {}) {
  const query = nameHe || nameEn;
  if (!query) return { refs: [], verified: false, faceDescription: "", errors: ["NO_NAME"] };
  const errors = [];

  const pages = [];
  if (sourceUrl) pages.push(sourceUrl);
  try {
    const rss = await fetchText(
      `https://www.bing.com/news/search?q=${encodeURIComponent(`"${query}"`)}&format=rss&setlang=he&cc=IL`,
      fetchImpl,
    );
    for (const link of parseNewsSearchLinks(rss, 8, { mustMention: nameHe || "" })) {
      if (!pages.includes(link)) pages.push(link);
    }
  } catch (error) {
    errors.push(`NEWS_SEARCH_${error.message}`);
  }

  const imageSources = [];
  await Promise.all(pages.map(async (pageUrl) => {
    try {
      const imageUrl = extractLeadImageUrl(await fetchText(pageUrl, fetchImpl), pageUrl);
      if (imageUrl) imageSources.push({ imageUrl, pageUrl, origin: pageUrl === sourceUrl ? "source-article" : "news-search" });
    } catch (error) {
      errors.push(`PAGE_${error.message}`);
    }
  }));
  // Keep the quote's own article first, then news in search order.
  imageSources.sort((a, b) => pages.indexOf(a.pageUrl) - pages.indexOf(b.pageUrl));
  try {
    for (const imageUrl of await commonsImageUrls(nameEn, fetchImpl)) {
      imageSources.push({ imageUrl, pageUrl: imageUrl, origin: "wikimedia-commons" });
    }
  } catch (error) {
    errors.push(`COMMONS_${error.message}`);
  }

  const seen = new Set();
  const candidates = [];
  for (const source of imageSources) {
    if (candidates.length >= 8) break;
    if (seen.has(source.imageUrl)) continue;
    seen.add(source.imageUrl);
    try {
      candidates.push({ ...source, ...(await fetchImage(source.imageUrl, fetchImpl)) });
    } catch (error) {
      errors.push(`IMAGE_${error.message}`);
    }
  }

  let keep = null;
  let faceDescription = "";
  try {
    const selection = await selectConsistentPhotos({ candidates, nameHe, nameEn, fetchImpl, env });
    if (selection) ({ keep, faceDescription } = selection);
  } catch (error) {
    errors.push(error.message);
  }
  const verified = Array.isArray(keep);
  // Unfiltered photos may include someone else, so fewer of them are used.
  const chosen = verified ? keep.map((i) => candidates[i]).slice(0, max) : candidates.slice(0, Math.min(max, 2));
  return {
    refs: chosen.map((c) => ({ ...c, verified })),
    verified,
    faceDescription: verified && chosen.length ? faceDescription : "",
    errors,
  };
}
