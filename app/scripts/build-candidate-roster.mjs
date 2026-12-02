#!/usr/bin/env node
/**
 * Builds app/data/candidate-roster-26.json — the post-election roster of ALL
 * parties and ALL their candidates for the 26th Knesset, with each candidate's
 * real placement (rank on the submitted list) and whether that placement was
 * actually elected (rank <= the list's final seat count).
 *
 * Sources (official):
 * - Final results (seats / votes / share): Central Elections Committee,
 *   https://votes26.bechirot.gov.il/ (final official results, Oct 2026)
 * - Candidate lists as approved by the CEC plenum on 2026-09-27:
 *   https://www.gov.il/he/pages/candidates-lists-26 (per-list pages mirrored
 *   in structured form at https://bechirot.fyi/lists/26/<letters>, which is
 *   what this script parses; names are in CEC order: surname first).
 *
 * Run: node scripts/build-candidate-roster.mjs
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outputPath = path.join(here, "..", "data", "candidate-roster-26.json");

// letters, official list name, final seats, valid votes, vote share %, contested
const LISTS = [
  ["מחל", "הליכוד בהנהגת בנימין נתניהו לראשות הממשלה", 27, 1167591, 20.51, true, "LIK"],
  ["דרך", "ישר! עם איזנקוט לראשות הממשלה מאחדים את ישראל", 21, 913629, 16.05, true, "YSR"],
  ["רק", "ביחד בראשות נפתלי בנט", 12, 532018, 9.35, true, "BYD"],
  ["ודם", "הרשימה המשותפת", 11, 500755, 8.80, true, "JNT"],
  ["אמת", "הדמוקרטים בראשות יאיר גולן", 8, 366278, 6.44, true, "DEM"],
  ["עם", "רע\"ם – הרשימה הערבית המאוחדת", 8, 337720, 5.93, true, "RAM"],
  ["ל", "ישראל ביתנו בראשות אביגדור ליברמן", 7, 337450, 5.93, true, "YB"],
  ["ב", "עוצמה יהודית בראשות איתמר בן גביר", 7, 326793, 5.74, true, "OTZ"],
  ["ג", "יהדות התורה והשבת אגודת ישראל – דגל התורה", 7, 312632, 5.49, true, "UTJ"],
  ["שס", "התאחדות הספרדים שומרי תורה תנועתו של מרן הרב עובדיה יוסף זצ\"ל", 6, 299533, 5.26, true, "SHS"],
  ["ט", "הציונות הדתית בראשות בצלאל סמוטריץ' וזהות בראשות משה פייגלין", 6, 290549, 5.11, true, "RZ"],
  ["די", "המילואימניקים והכלכלית בראשות יועז הנדל וירון זליכה", 0, 155199, 2.73, true, "RSE"],
  ["ך", "עמך ישראל בראשות עופר וינטר", 0, 95764, 1.68, true, "AMH"],
  ["נר", "צבע שחור – מגן עולם התורה", 0, 11271, 0.20, true, null],
  ["זך", "הציבור החרדי בראשות מוטי ליטנר", 0, 10604, 0.19, true, null],
  ["ני", "נעם לישראל למען עתיד הילדים בראשות אבי מעוז", 0, 9928, 0.17, true, null],
  ["בי", "צומת בית ישראל", 0, 5713, 0.10, true, null],
  ["ד", "השותפות לכולם", 0, 4077, 0.07, true, null],
  ["צדק", "שרשר לאהבה ואחדות העם", 0, 2086, 0.04, true, null],
  ["בד", "מפלגת ביחד נצליח – רשימה משותפת ערבית יהודית בראשות אבי שקד", 0, 1438, 0.03, true, null],
  ["צף", "הפיראטים – צפים לטוב", 0, 1049, 0.02, true, null],
  ["י", "ישראל תחילה בראשות שרן השכל", 0, 933, 0.02, true, null],
  ["קך", "סדר-חדש לכינון חוקה, להפרדת רשויות ולבחירות אישיות", 0, 918, 0.02, true, null],
  ["פה", "אני ואתה מפלגת העם הישראלית", 0, 871, 0.02, true, null],
  ["קץ", "משפט צדק", 0, 778, 0.01, true, null],
  ["נקי", "התיקון לשיטת הבחירות והממשל", 0, 761, 0.01, true, null],
  ["בקר", "אורות השחר בראשות ניסים לוק", 0, 747, 0.01, true, null],
  ["קה", "קול הנשים", 0, 712, 0.01, true, null],
  ["רץ", "הקהל – מפלגה כלל חרדית שנציגיה נבחרים על ידי הציבור בראשות הרב שלמה אלבוים", 0, 580, 0.01, true, null],
  ["ק", "תקומה", 0, 569, 0.01, true, null],
  ["נף", "שמע בראשות נפתלי גולדמן", 0, 524, 0.01, true, null],
  ["ז", "בטח – בטחון חברתי בראשות סמיון גרפמן", 0, 501, 0.01, true, null],
  ["נץ", "ביטחון אישי", 0, 482, 0.01, true, null],
  ["יק", "גה\"ת – גוש התנ\"כי", 0, 399, 0.01, true, null],
  ["ה", "גן עדן בראשות ישוע ישראל בן דוד", 0, 322, 0.01, true, null],
  ["זץ", "ברית עולם לגאולת ישראל", 0, 252, 0.00, true, null],
  ["כן", "כחול לבן בראשות בני גנץ", 0, 0, 0, false, "BW"],
  ["צבי", "תנועת אחי תנועתו של הרב יורם אברג'ל זצ\"ל", 0, 0, 0, false, null],
];

function parseCandidates(html) {
  const out = [];
  const olRe = /<ol class="roster">([\s\S]*?)<\/ol>/g;
  let ol;
  while ((ol = olRe.exec(html))) {
    const liRe = /<li[^>]*>([\s\S]*?)<\/li>/g;
    let li;
    while ((li = liRe.exec(ol[1]))) {
      const rankMatch = /<bdi>(\d+)<\/bdi>/.exec(li[1]);
      const nameMatch = /<\/bdi><\/span>\s*<span>([^<]+)/.exec(li[1].replace(/\s+/g, " "))
        || /<span>([^<]+)<span class="dim">/.exec(li[1].replace(/\s+/g, " "));
      if (!rankMatch || !nameMatch) continue;
      const nameHe = nameMatch[1]
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
        .replace(/&quot;/g, "\"")
        .replace(/&amp;/g, "&")
        .trim()
        .replace(/\s+/g, " ");
      out.push({ rank: Number(rankMatch[1]), nameHe });
    }
  }
  out.sort((a, b) => a.rank - b.rank);
  return out;
}

const parties = [];
let totalCandidates = 0;
for (const [letters, nameHe, seats, votes, voteSharePct, contested, gamePartyId] of LISTS) {
  const url = `https://bechirot.fyi/lists/26/${encodeURIComponent(letters)}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`FETCH_${response.status}_${letters}`);
  const candidates = parseCandidates(await response.text());
  totalCandidates += candidates.length;
  parties.push({
    letters,
    nameHe,
    gamePartyId,
    seats,
    votes,
    voteSharePct,
    passedThreshold: seats > 0,
    contested,
    candidates: candidates.map((c) => ({
      rank: c.rank,
      nameHe: c.nameHe,
      elected: Boolean(contested && seats > 0 && c.rank <= seats),
    })),
  });
  console.log(`${letters} ${nameHe}: ${candidates.length} candidates, ${seats} seats`);
}

const roster = {
  schemaVersion: 1,
  election: "26th Knesset",
  asOfDate: "2026-10-30",
  note: "Final official results. nameHe is the CEC submitted form (surname first). elected = rank <= final seats of the list. Lists כן and צבי were approved but did not contest the election.",
  sources: [
    "https://votes26.bechirot.gov.il/",
    "https://www.gov.il/he/pages/candidates-lists-26",
    "https://bechirot.fyi/lists/26",
  ],
  parties,
};

await writeFile(outputPath, `${JSON.stringify(roster, null, 2)}\n`);
console.log(`Wrote ${outputPath}: ${parties.length} lists, ${totalCandidates} candidates`);
