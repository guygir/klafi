import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { cardsForLevel } from "../server/progression.js";
import { referralLevelGate } from "../server/referral.js";

const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const studio = JSON.parse(await readFile(new URL("../data/studio-content.json", import.meta.url), "utf8"));

test("heard-you: golden invite line with the player's own link and the real level gate", () => {
  assert.match(html, /<div id="heard-you-invite" class="heard-you-invite" hidden>[\s\S]*הזמינו חברים בעזרת הקישור:[\s\S]*id="heard-you-invite-link"[\s\S]*הם הגיעו לרמה 4\? תקבלו חבילה מתנה!/);
  assert.match(app, /const link = inviteShareUrl\(model\.serverState\?\.referralCode \|\| heardYouCodeFetch\?\.code\);\n  if \(!elements\.heardYouInvite\) return;/);
  assert.match(app, /הם הגיעו לרמה \$\{referralLevel\(\)\}\? תקבלו חבילה מתנה!/);
  assert.match(app, /elements\.heardYouInviteLink\?\.addEventListener\("click", \(\) => copyInviteLink\(\)\);/);
  assert.equal(referralLevelGate(studio.gameConfig), 4, "the copy says level 4");
  assert.equal(cardsForLevel(4), 26, "the profile note says 26 cards");
});

test("heard-you: new notes show once for everyone (old '1' flag no longer counts as seen)", () => {
  assert.match(app, /const HEARD_YOU_NOTES = "packs-2027";/);
  assert.match(app, /localStorage\.getItem\(HEARD_YOU_KEY\) === HEARD_YOU_NOTES/);
  assert.match(app, /localStorage\.setItem\(HEARD_YOU_KEY, HEARD_YOU_NOTES\)/);
});

test("heard-you: auto-opens once again, only after the tutorial and after the calendar", () => {
  assert.match(app, /function maybeAutoShowHeardYou\(\) \{\n  if \(!document\.querySelector\("#home-view"\)\?\.classList\.contains\("active"\)\) return false;\n  \/\/ The tutorial[^\n]*\n  if \(tipsBusy\(\)\) heardYouEntryHadTutorial = true;\n  if \(heardYouEntryHadTutorial\) return false;/);
  assert.match(app, /if \(!tipsBusy\(\) && !maybeShowStreakCalendar\(\)\) onHeardYouTodayEntry\(\);/);
  assert.match(app, /maybeShowTradeNotice\(\);\n  maybeAutoShowHeardYou\(\);\n  return false;/);
});

test("heard-you: a cold load without referralCode fetches it once and repaints", () => {
  assert.match(app, /request\("\/api\/state"\)\n        \.then\(\(state\) => \{ heardYouCodeFetch\.code = state\?\.referralCode \|\| null; \}\)/);
  assert.match(app, /if \(elements\.heardYouDialog\?\.open\) paintHeardYouInvite\(\);/);
});

test("heard-you: opens on any Today entry where the tutorial doesn't pop; no visit counter", () => {
  assert.doesNotMatch(app, /klafi-heard-you-today-visits|heardYouTodayVisits/);
  assert.match(app, /if \(name === "home"\) onHeardYouTodayEntry\(\);/);
  assert.match(app, /if \(!tipsBusy\(\) && !maybeShowStreakCalendar\(\)\) onHeardYouTodayEntry\(\);/);
  assert.match(app, /if \(!document\.querySelector\("#home-view"\)\?\.classList\.contains\("active"\)\) return false;\n  \/\/ The tutorial[^\n]*\n  if \(tipsBusy\(\)\) heardYouEntryHadTutorial = true;\n  if \(heardYouEntryHadTutorial\) return false;/);
});
