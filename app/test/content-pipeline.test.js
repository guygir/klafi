import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createKalpiApp } from "../server/app.js";
import { runtimePaths } from "../server/runtime.js";
import { computeCoverageScore, findRosterMember, parseRssItems, resolveRosterQuote, selectArticlesToScan, stripHtml, unwrapNewsSearchLink } from "../server/pipeline/daily-scrape.js";
import { normalizePackConfig } from "../server/pack-config.js";
import { composeWeeklySet } from "../server/pipeline/weekly-set.js";
import { JsonStore } from "../server/store.js";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

function mockPipelineFetch({ imageRequests = null } = {}) {
  return async (url, options = {}) => {
    const target = String(url);
    // 1. Mock RSS feed
    if (target.includes("mock-news.example/rss")) {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title>עימות סוער בוועדת הכספים</title>
          <link>https://mock-news.example/article/101?utm_source=x</link>
          <description>ח"כ דני לוי תקף את ההצעה במהלך הדיון.</description>
          <pubDate>${new Date(Date.now() - 4 * 3600000).toUTCString()}</pubDate>
        </item>
        <item>
          <title>נאום במליאת הכנסת</title>
          <link>https://mock-news.example/article/102</link>
          <description>בנימין נתניהו השיב במליאה.</description>
          <pubDate>${new Date(Date.now() - 3 * 3600000).toUTCString()}</pubDate>
        </item>
        <item>
          <title>ראיון עם איש עסקים</title>
          <link>https://mock-news.example/article/103</link>
          <description>איש עסקים מספר על תאונת עבודה במפעל.</description>
          <pubDate>${new Date(Date.now() - 2 * 3600000).toUTCString()}</pubDate>
        </item>
      </channel></rss>`;
      return new Response(xml, { status: 200, headers: { "content-type": "application/xml" } });
    }
    // 2. Mock article HTML pages
    if (target.includes("mock-news.example/article/101")) {
      return new Response("<html><head><meta property=\"og:image\" content=\"https://mock-img.example/article-101.jpg\"></head><body><p>גדי איזנקוט אמר: \"אי אפשר לנהל תקציב בלי שקיפות לציבור\".</p></body></html>", { status: 200 });
    }
    if (target.includes("mock-news.example/article/102")) {
      return new Response("<html><body><p>בנימין נתניהו השיב: \"הציבור זוכר כל מילה שנאמרה כאן\".</p></body></html>", { status: 200 });
    }
    if (target.includes("mock-news.example/article/103")) {
      // Eisenkot is mentioned at the top; a businessman (not on the roster) says
      // the quoted line much later. This must never be attributed to Eisenkot.
      const filler = "הכתבה ממשיכה ברקע ארוך על מצב המשק, על תקציבים, על ועדות ועל דיונים ציבוריים נוספים שנמשכו שעות ארוכות בכנסת ומחוצה לה. ".repeat(4);
      return new Response(`<html><body><p>גדי איזנקוט נשאל בפתח הכתבה על המצב הפוליטי.</p><p>${filler}</p><p>איש העסקים רוני שדה סיפר: "החלקתי על זכוכיות במפעל שלי".</p></body></html>`, { status: 200 });
    }
    // Likeness search: news RSS -> article lead photo -> photo bytes.
    if (target.startsWith("https://www.bing.com/news/search")) {
      const link = `https://www.bing.com/news/apiclick.aspx?ref=x&amp;url=${encodeURIComponent("https://mock-news.example/profile/1")}&amp;c=1`;
      return new Response(`<rss><channel><item><title>ראיון עם גדי איזנקוט</title><link>${link}</link></item><item><title>כתבה ישנה</title><link>https://mock-news.example/old</link></item></channel></rss>`, { status: 200 });
    }
    if (target.includes("mock-news.example/profile/1")) {
      return new Response("<html><head><meta property=\"og:image\" content=\"https://mock-img.example/profile-1.jpg\"></head><body>פרופיל</body></html>", { status: 200 });
    }
    if (target.startsWith("https://mock-img.example/")) {
      return new Response(Buffer.alloc(16 * 1024, 7), { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    // Gemini image model (accepts reference images).
    if (target.includes("generativelanguage.googleapis.com") && target.includes("flash-image:generateContent")) {
      const reqBody = JSON.parse(options.body || "{}");
      imageRequests?.push(reqBody);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: TINY_PNG_BASE64 } }] } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    // Likeness filter: keep every candidate photo.
    if (target.includes("generativelanguage.googleapis.com") && target.includes("generateContent")
      && String(options.body || "").includes("lead images of news articles")) {
      const parts = JSON.parse(options.body).contents[0].parts;
      const keep = parts.slice(1).map((_, index) => index);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ keep, faceDescription: "Long broad face, receding temples, thick dark beard." }) }] } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    // 3. Mock Gemini LLM quote extractor
    if (target.includes("generativelanguage.googleapis.com") && target.includes("generateContent")) {
      const reqBody = JSON.parse(options.body || "{}");
      const promptText = reqBody?.contents?.[0]?.parts?.[0]?.text || "";
      const quotes = promptText.includes("article/101")
        ? [{
            memberId: "YSR-C001",
            speakerNameHe: "גדי איזנקוט",
            originalText: "אי אפשר לנהל תקציב בלי שקיפות לציבור",
            displayText: "אי אפשר לנהל תקציב בלי שקיפות לציבור",
            quoteStatus: "exact",
            evidenceHe: "גדי איזנקוט אמר",
            contextHe: "נאמר בדיון ועדת הכספים בכנסת.",
            rationaleHe: "ציטוט חד וברור סביב תקציב המדינה.",
            suggestedScene: "Knesset Finance Committee table with stacks of budget binders on parchment.",
          }]
        : promptText.includes("article/103")
          ? [{
              // The model correctly identifies the speaker as the businessman —
              // off the roster, so the server must drop the quote.
              speakerNameHe: "רוני שדה",
              originalText: "החלקתי על זכוכיות במפעל שלי",
              displayText: "החלקתי על זכוכיות במפעל שלי",
              quoteStatus: "exact",
              evidenceHe: "איש העסקים רוני שדה סיפר",
              contextHe: "ראיון עם איש עסקים.",
              rationaleHe: "דובר שאינו ברשימת המועמדים.",
              suggestedScene: "Factory floor with broken glass.",
            }]
          : [{
              memberId: "LIK-C001",
              speakerNameHe: "בנימין נתניהו",
              originalText: "הציבור זוכר כל מילה שנאמרה כאן",
              displayText: "הציבור זוכר כל מילה שנאמרה כאן",
              quoteStatus: "exact",
              evidenceHe: "בנימין נתניהו השיב",
              contextHe: "נאמר במהלך נאום במליאת הכנסת.",
              rationaleHe: "אמירה זכירה במליאה.",
              suggestedScene: "Knesset plenum podium with dramatic warm ink shadows.",
            }];
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ quotes }) }] } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    // 4. Mock Gemini Imagen API
    if (target.includes("generativelanguage.googleapis.com") && target.includes(":predict")) {
      return new Response(
        JSON.stringify({ predictions: [{ bytesBase64Encoded: TINY_PNG_BASE64, mimeType: "image/png" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    // 5. Mock Vercel Blob upload
    if (target.startsWith("https://blob.vercel-storage.com/")) {
      const slug = target.split("/").pop();
      return new Response(
        JSON.stringify({ url: `https://demo.public.blob.vercel-storage.com/${slug}` }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("Not Found", { status: 404 });
  };
}

async function api(base, pathname, { method = "GET", headers = {}, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, body: json };
}

test("RSS parser strips tracking params and coverage scorer boosts underrepresented MKs & parties", () => {
  const items = parseRssItems(`<rss><channel><item><title>כותרת</title><link>https://a.co.il/p/1?utm_campaign=x&amp;fbclid=9</link></item></channel></rss>`);
  assert.equal(items.length, 1);
  assert.equal(items[0].link, "https://a.co.il/p/1");

  const existing = [
    { titleHe: "בנימין נתניהו", set: "LIKUD" },
    { titleHe: "בנימין נתניהו", set: "LIKUD" },
    { titleHe: "בנימין נתניהו", set: "LIKUD" },
    { titleHe: "מירי רגב", set: "LIKUD" },
  ];
  const freshScore = computeCoverageScore({ speakerNameHe: "ח\"כ חדש", partyId: "YESH_ATID", existingCards: existing });
  const repeatScore = computeCoverageScore({ speakerNameHe: "בנימין נתניהו", partyId: "LIKUD", existingCards: existing });
  assert.ok(freshScore > repeatScore, `expected fresh speaker (${freshScore}) > repeated speaker (${repeatScore})`);

  const pack = normalizePackConfig({
    sets: [{ id: "week-2026-w49", weight: 40, rarities: { Common: 50, Uncommon: 30, Rare: 20 } }],
  });
  assert.ok(pack.sets.some((s) => s.id === "week-2026-w49" && s.weight === 40), "dynamic weekly set preserved in pack-config");
});

test("post-election CEC roster: all lists, real placements, exactly 120 elected", async () => {
  const { readFile } = await import("node:fs/promises");
  const roster = JSON.parse(await readFile(path.join(runtimePaths().appRoot, "data/candidate-roster-26.json"), "utf8"));
  assert.equal(roster.parties.length, 38);
  const candidates = roster.parties.flatMap((p) => p.candidates);
  assert.ok(candidates.length > 1300, `expected 1300+ candidates, got ${candidates.length}`);
  assert.equal(candidates.filter((c) => c.elected).length, 120);
  assert.equal(roster.parties.reduce((sum, p) => sum + p.seats, 0), 120);
  const yashar = roster.parties.find((p) => p.letters === "דרך");
  assert.equal(yashar.seats, 21);
  assert.equal(yashar.candidates[0].rank, 1);
  assert.equal(yashar.candidates[0].elected, true);
  assert.equal(yashar.candidates[21].elected, false, "rank 22 in a 21-seat list is a real placement that was not elected");
  // CEC surname-first form matches the article given-first form by token set.
  const member = resolveRosterQuote({
    quote: { speakerNameHe: "גדי איזנקוט", originalText: "הסולידריות היא העתיד", displayText: "הסולידריות היא העתיד" },
    article: { title: "", description: "", body: "הוא אמר: \"הסולידריות היא העתיד\"." },
    members: [{ id: "YSR-C001", nameHe: "איזנקוט גד", nameEn: "", partyId: "YSR" }],
  });
  assert.equal(member?.id, "YSR-C001");
});

test("attribution gate: roster members only + verbatim quote (attribution itself is the model's reading)", () => {
  const members = [
    { id: "YSR-M01", nameHe: "גדי איזנקוט", nameEn: "Gadi Eisenkot", partyId: "YSR" },
    { id: "LIK-M01", nameHe: "בנימין נתניהו", nameEn: "Benjamin Netanyahu", partyId: "LIK" },
  ];
  // Roster speaker + quote present in the article: accepted. There is no
  // name-proximity rule — the model reads who said it from the full context.
  const ok = resolveRosterQuote({
    quote: { memberId: "YSR-M01", speakerNameHe: "גדי איזנקוט", originalText: "הסולידריות היא העתיד המשותף", displayText: "הסולידריות היא העתיד המשותף" },
    article: { title: "", description: "", body: "בראיון ארוך שנערך עמו השבוע הוא אמר בין היתר: \"הסולידריות היא העתיד המשותף\"." },
    members,
  });
  assert.equal(ok?.id, "YSR-M01");

  // Off-roster speaker: dropped even when the quote is verbatim and attributed.
  const offRoster = resolveRosterQuote({
    quote: { speakerNameHe: "רוני שדה", originalText: "החלקתי על זכוכיות", displayText: "החלקתי על זכוכיות" },
    article: { title: "", description: "", body: "איש העסקים דוד לוי סיפר: \"החלקתי על זכוכיות\"." },
    members,
  });
  assert.equal(offRoster, null);

  // Invented quote (not in the article at all): dropped.
  const invented = resolveRosterQuote({
    quote: { memberId: "LIK-M01", speakerNameHe: "בנימין נתניהו", originalText: "משפט שלא נאמר מעולם בשום מקום", displayText: "משפט שלא נאמר מעולם בשום מקום" },
    article: { title: "", description: "", body: "בנימין נתניהו נאם במליאה על התקציב." },
    members,
  });
  assert.equal(invented, null);

  // Article HTML encodes Hebrew acronyms (רע&quot;מ, &#x27;) — decoded before the verbatim check.
  const encoded = resolveRosterQuote({
    quote: { memberId: "LIK-M01", originalText: "ממשלה שתלויה ברע\"מ או ב'משותפת'", displayText: "ממשלה שתלויה ברע\"מ" },
    article: { title: "", description: "", body: stripHtml("<p>&quot;ממשלה שתלויה ברע&quot;מ או ב&#x27;משותפת&#x27;&quot;</p>") },
    members,
  });
  assert.equal(encoded?.id, "LIK-M01");
});

test("several quotes from one article are kept; a hand-picked set keeps every pick in order", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kalpi-cands-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new JsonStore(path.join(dir, "state.json"));
  await store.init();
  const base = { sourceUrl: "https://news.example/speech", publisher: "ynet", status: "approved" };
  const first = await store.upsertQuoteCandidates([
    { ...base, speakerNameHe: "נפתלי בנט", partyId: "BYD", displayText: "מה עם היועצים הקטארים שלך?" },
    { ...base, speakerNameHe: "בנימין נתניהו", partyId: "LIK", displayText: "אסור שתקום פה ממשלה שתלויה ברע\"מ", cardKind: "moment" },
    { ...base, speakerNameHe: "נפתלי בנט", partyId: "BYD", displayText: "מה עם היועצים הקטארים שלך?" },
  ]);
  assert.deepEqual(first, { inserted: 2, skipped: 1 });

  // Three quotes by one speaker would exceed the auto-compose speaker cap.
  await store.upsertQuoteCandidates([1, 2, 3].map((n) => ({
    sourceUrl: `https://news.example/golan-${n}`, speakerNameHe: "יאיר גולן", partyId: "DEM", displayText: `ציטוט ${n} של גולן`, status: "approved",
  })));
  const approved = await store.listQuoteCandidates({ status: "approved" });
  const idOf = (text) => approved.find((c) => c.displayText === text).id;
  const picks = ["ציטוט 3 של גולן", "אסור שתקום פה ממשלה שתלויה ברע\"מ", "ציטוט 1 של גולן", "ציטוט 2 של גולן"].map(idOf);
  const { set } = await composeWeeklySet({ store, setId: "w99", candidateIds: picks });
  assert.deepEqual(set.cards.map((c) => c.candidateId), picks);
  assert.equal(set.cards[1].cardKind, "moment");
  assert.equal(set.cards[0].cardKind, "quote");
});

test("speaker names match CEC spellings: hyphens, middle names, full/defective spelling", () => {
  const members = [
    { id: "LIK-C021", nameHe: "ביסמוט בעז" },
    { id: "OTZ-C005", nameHe: "סון הר-מלך לימור" },
    { id: "UTJ-C118", nameHe: "גפני משה רפאל" },
    { id: "UTJ-C107", nameHe: "גפני אליהו" },
    { id: "LIK-C001", nameHe: "נתניהו בנימין" },
  ];
  assert.equal(findRosterMember({ speakerNameHe: "בועז ביסמוט" }, members)?.id, "LIK-C021");
  assert.equal(findRosterMember({ speakerNameHe: "ח\"כ לימור סון הר מלך" }, members)?.id, "OTZ-C005");
  assert.equal(findRosterMember({ speakerNameHe: "משה גפני" }, members)?.id, "UTJ-C118");
  assert.equal(findRosterMember({ speakerNameHe: "גפני" }, members), null, "ambiguous surname stays unmatched");
  assert.equal(findRosterMember({ speakerNameHe: "יאיר נתניהו" }, members), null, "relatives are not the candidate");
});

test("full automated pipeline: daily scrape -> Checkpoint 1 -> weekly set + per-week style -> API art + Blob -> Checkpoint 2 publish live without redeploy", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-pipeline-"));
  const imageRequests = [];
  const handler = await createKalpiApp({
    ...runtimePaths(),
    dataDir,
    debugEnabled: false,
    studioSecret: "test-studio-secret",
    cronSecret: "test-cron-secret",
    databaseUrl: null,
    pipelineFetch: mockPipelineFetch({ imageRequests }),
    pipelineEnv: {
      GEMINI_API_KEY: "fake-gemini-key",
      BLOB_READ_WRITE_TOKEN: "fake-blob-token",
    },
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });

  const studioHeaders = { "x-kalpi-studio": "test-studio-secret" };
  const cronHeaders = { authorization: "Bearer test-cron-secret" };

  // Unauthorized request fails closed with 404
  const unauth = await api(base, "/api/studio/pipeline/candidates");
  assert.equal(unauth.status, 404);

  // Stage 1: Daily scrape triggered via CRON_SECRET
  const scrape = await api(base, "/api/studio/pipeline/scrape", {
    method: "POST",
    headers: cronHeaders,
    body: {
      sources: [{ id: "mock-news", publisher: "חדשות בדיקה", rssUrl: "https://mock-news.example/rss", maxItems: 5 }],
      maxArticles: 5,
    },
  });
  assert.equal(scrape.status, 200);
  assert.equal(scrape.body.inserted, 2);
  assert.equal(scrape.body.unverifiedSkipped, 1, "the businessman's line must be filtered (off-roster speaker)");

  // Re-running scrape skips duplicates cleanly
  const scrapeAgain = await api(base, "/api/studio/pipeline/scrape", {
    method: "POST",
    headers: cronHeaders,
    body: {
      sources: [{ id: "mock-news", publisher: "חדשות בדיקה", rssUrl: "https://mock-news.example/rss", maxItems: 5 }],
      maxArticles: 5,
    },
  });
  assert.equal(scrapeAgain.body.inserted, 0);
  assert.ok(scrapeAgain.body.duplicatesSkipped >= 2);

  // Checkpoint 1: Guy reviews and approves both quotes in Studio
  const queue = await api(base, "/api/studio/pipeline/candidates?status=pending", { headers: studioHeaders });
  assert.equal(queue.status, 200);
  assert.equal(queue.body.candidates.length, 2);
  for (const cand of queue.body.candidates) {
    const approve = await api(base, `/api/studio/pipeline/candidates/${cand.id}`, {
      method: "PATCH",
      headers: studioHeaders,
      body: { status: "approved" },
    });
    assert.equal(approve.status, 200);
    assert.equal(approve.body.candidate.status, "approved");
  }

  // Stage 2: Compose weekly draft set from approved quotes
  const composed = await api(base, "/api/studio/pipeline/sets/compose", {
    method: "POST",
    headers: studioHeaders,
    body: {
      setId: "week-2026-w49",
      nameHe: "שבוע התקציב 2026",
      targetCount: 10,
      packWeight: 40,
    },
  });
  assert.equal(composed.status, 201);
  assert.equal(composed.body.set.id, "week-2026-w49");
  assert.equal(composed.body.set.cards.length, 2);
  assert.equal(composed.body.set.publishCheck.ok, false, "cannot publish before art is approved");

  // Customize per-week style & visual context and rebuild prompts
  const styled = await api(base, "/api/studio/pipeline/sets/week-2026-w49", {
    method: "PATCH",
    headers: studioHeaders,
    body: {
      rebuildPrompts: true,
      stylePreset: {
        themeName: "שבוע התקציב · אווירת לילה בכנסת",
        visualContext: "Late-night Knesset budget filibuster under warm brass desk lamps",
        paletteNotes: "Deep navy night, warm brass lamp glow, parchment paper",
      },
    },
  });
  assert.equal(styled.status, 200);
  // The shared system prompt lives on the set; the card stores only its own reference.
  assert.match(styled.body.set.stylePreset.visualContext, /Late-night Knesset budget filibuster/);
  assert.match(styled.body.set.cards[0].artPrompt, /Subject: recognizable editorial portrait/);
  assert.doesNotMatch(styled.body.set.cards[0].artPrompt, /Late-night Knesset budget filibuster/);

  // Publish gate blocks premature publish
  const blockedPublish = await api(base, "/api/studio/pipeline/sets/week-2026-w49/publish", {
    method: "POST",
    headers: studioHeaders,
    body: {},
  });
  assert.equal(blockedPublish.status, 409);
  assert.equal(blockedPublish.body.error, "PUBLISH_GATE_BLOCKED");

  // Generate art for card 1 via mocked Gemini Imagen + Vercel Blob
  const [card1, card2] = styled.body.set.cards;
  const genArt = await api(base, "/api/studio/pipeline/sets/week-2026-w49/generate-art", {
    method: "POST",
    headers: studioHeaders,
    body: { cardId: card1.id },
  });
  assert.equal(genArt.status, 200);
  assert.equal(genArt.body.generatedCount, 1);
  const updatedCard1 = genArt.body.set.cards.find((c) => c.id === card1.id);
  assert.match(updatedCard1.artUrl, /^https:\/\/demo\.public\.blob\.vercel-storage\.com\//);
  assert.equal(updatedCard1.artStatus, "generated");
  // Final image prompt = shared set system prompt + the card's own reference.
  assert.match(updatedCard1.artMeta.finalPrompt, /Late-night Knesset budget filibuster/);
  assert.match(updatedCard1.artMeta.finalPrompt, /Subject: recognizable editorial portrait/);
  assert.match(updatedCard1.artMeta.finalPrompt, /Likeness \(mandatory\)/);
  // Likeness photos found online (source article + news search), filtered, then
  // attached to the image request together with the set's style sheets.
  assert.ok(updatedCard1.artMeta.likenessRefs.length >= 1, "likeness photos found");
  assert.equal(updatedCard1.artMeta.likenessVerified, true);
  assert.deepEqual(updatedCard1.artMeta.styleReferences, ["doodle-pencil-hands.png", "doodle-marker-sheet.png"]);
  const lastImageRequest = imageRequests.at(-1);
  const attached = lastImageRequest.contents[0].parts.filter((part) => part.inlineData).length;
  assert.equal(attached, updatedCard1.artMeta.likenessRefs.length + 2);
  assert.match(lastImageRequest.contents[0].parts[0].text, /recent PHOTOS of the real person/);
  assert.match(lastImageRequest.contents[0].parts[0].text, /draw exactly this face\): Long broad face, receding temples/);
  assert.equal(updatedCard1.artMeta.faceDescription, "Long broad face, receding temples, thick dark beard.");

  // Checkpoint 2: approve card 1 art + upload manual custom art for card 2
  const approveCard1 = await api(base, `/api/studio/pipeline/sets/week-2026-w49/cards/${card1.id}`, {
    method: "PATCH",
    headers: studioHeaders,
    body: { artStatus: "approved" },
  });
  assert.equal(approveCard1.status, 200);

  const uploadCard2 = await api(base, `/api/studio/pipeline/sets/week-2026-w49/cards/${card2.id}/upload-art`, {
    method: "POST",
    headers: studioHeaders,
    body: { dataUrl: `data:image/png;base64,${TINY_PNG_BASE64}` },
  });
  assert.equal(uploadCard2.status, 200);
  assert.equal(uploadCard2.body.card.artStatus, "approved");
  assert.equal(uploadCard2.body.set.publishCheck.ok, true);

  // Publish Set live!
  const published = await api(base, "/api/studio/pipeline/sets/week-2026-w49/publish", {
    method: "POST",
    headers: studioHeaders,
    body: {},
  });
  assert.equal(published.status, 200);
  assert.equal(published.body.set.status, "published");

  // Verify live catalog, releaseSets, and set-complete achievement updated immediately with zero redeploy!
  const session = await api(base, "/api/session", { method: "POST" });
  const playerHeaders = { authorization: `Bearer ${session.body.token}` };
  const catalog = await api(base, "/api/catalog", { headers: playerHeaders });
  assert.equal(catalog.status, 200);
  const liveWeeklyCards = catalog.body.cards.filter((c) => c.releaseSetId === "week-2026-w49");
  assert.equal(liveWeeklyCards.length, 2);
  assert.ok(liveWeeklyCards.every((c) => c.idleEligible === true && /^https:\/\//.test(c.artUrl)));

  const state = await api(base, "/api/state", { headers: playerHeaders });
  assert.ok(
    state.body.achievements.some((a) => a.id === "set-complete:week-2026-w49"),
    "publishing a weekly set automatically registers its set-complete achievement",
  );
});

test("local (non-Blob) art publishes live, is served, and the client artUrl keeps root-relative URLs", async (t) => {
  const { readFile } = await import("node:fs/promises");
  const clientJs = await readFile(path.join(runtimePaths().appRoot, "public/app.js"), "utf8");
  assert.match(clientJs, /card\?\.artUrl && card\.artUrl\.startsWith\("\/"\)/, "client artUrl must not drop /generated-art/ URLs");

  const dataDir = await mkdtemp(path.join(os.tmpdir(), "kalpi-pipeline-local-"));
  const handler = await createKalpiApp({
    ...runtimePaths(),
    dataDir,
    debugEnabled: false,
    studioSecret: "test-studio-secret",
    databaseUrl: null,
    pipelineEnv: {},
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const studioHeaders = { "x-kalpi-studio": "test-studio-secret" };

  const created = await api(base, "/api/studio/pipeline/candidates", {
    method: "POST",
    headers: studioHeaders,
    body: {
      speakerNameHe: "דני לוי",
      speakerNameEn: "Dani Levi",
      partyId: "YESH_ATID",
      publisher: "Mock News",
      sourceUrl: "https://mock-news.example/article/local-1",
      displayText: "שקיפות היא לא סיסמה, היא שיטת עבודה",
      contextHe: "נאמר בדיון ועדת הכספים.",
      suggestedRarity: "Common",
      status: "approved",
    },
  });
  assert.equal(created.status, 201);

  const composed = await api(base, "/api/studio/pipeline/sets/compose", {
    method: "POST",
    headers: studioHeaders,
    body: { setId: "week-2026-w50", nameHe: "סט מקומי", targetCount: 5 },
  });
  assert.equal(composed.status, 201);
  const card = composed.body.set.cards[0];

  // >16KB payload: regression for the upload-art body limit (real portraits are ~300KB+).
  const bigPngBase64 = Buffer.concat([
    Buffer.from(TINY_PNG_BASE64, "base64"),
    Buffer.alloc(48 * 1024),
  ]).toString("base64");
  const uploaded = await api(base, `/api/studio/pipeline/sets/week-2026-w50/cards/${card.id}/upload-art`, {
    method: "POST",
    headers: studioHeaders,
    body: { dataUrl: `data:image/png;base64,${bigPngBase64}` },
  });
  assert.equal(uploaded.status, 200);
  assert.match(uploaded.body.card.artUrl, /^\/generated-art\//);

  const published = await api(base, "/api/studio/pipeline/sets/week-2026-w50/publish", {
    method: "POST",
    headers: studioHeaders,
    body: {},
  });
  assert.equal(published.status, 200);

  const artResponse = await fetch(`${base}${uploaded.body.card.artUrl}`);
  assert.equal(artResponse.status, 200);
  assert.ok((await artResponse.arrayBuffer()).byteLength > 0);

  const session = await api(base, "/api/session", { method: "POST" });
  const catalog = await api(base, "/api/catalog", { headers: { authorization: `Bearer ${session.body.token}` } });
  const live = catalog.body.cards.filter((c) => c.releaseSetId === "week-2026-w50");
  assert.equal(live.length, 1);
  assert.match(live[0].artUrl, /^\/generated-art\//);
  assert.equal(live[0].idleEligible, true);
});

test("news-search feeds unwrap to the publisher URL", () => {
  const wrapped = "https://www.bing.com/news/apiclick.aspx?ref=FexRss&url=https%3a%2f%2f13tv.co.il%2fitem%2fnews%2fpolitics%2fx-1%2f&c=1";
  assert.equal(unwrapNewsSearchLink(wrapped), "https://13tv.co.il/item/news/politics/x-1/");
  assert.equal(unwrapNewsSearchLink("https://www.ynet.co.il/news/article/abc"), "https://www.ynet.co.il/news/article/abc");
  const [item] = parseRssItems(`<rss><channel><item><title>t</title><link>${wrapped.replace(/&/g, "&amp;")}</link></item></channel></rss>`);
  assert.equal(item.link, "https://13tv.co.il/item/news/politics/x-1");
});

test("scan selection gives every source a turn and puts political/interview items first", () => {
  const feed = (pub, titles) => titles.map((title, i) => ({ title, description: "", link: `https://${pub}.example/${i}` }));
  const perSource = [
    feed("ynet", ["מזג האוויר", "תאונה בכביש 6", "ספורט", "בנט תקף את נתניהו", "מתכון"]),
    feed("walla", ["כלכלה", "סלבס", "טכנולוגיה"]),
    feed("tv13", ["סמוטריץ' בראיון: \"לא נוותר\"", "בידור"]),
  ];
  const members = [{ nameHe: "נפתלי בנט" }, { nameHe: "בצלאל סמוטריץ'" }];
  const picked = selectArticlesToScan(perSource, { maxArticles: 4, members });
  assert.deepEqual(picked.slice(0, 2).map((a) => a.title), ["בנט תקף את נתניהו", "סמוטריץ' בראיון: \"לא נוותר\""]);
  assert.equal(picked.length, 4);
  assert.ok(picked.some((a) => a.link.startsWith("https://walla.")), "a low-scoring source still gets a slot");
});
