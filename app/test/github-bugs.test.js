import assert from "node:assert/strict";
import test from "node:test";
import {
  BUG_RATE_COOKIE,
  correctionReportKind,
  createGithubBugFromBody,
  createGithubIssueFromCorrection,
  parseGithubRepo,
  rateCookie,
  reportKind,
  sanitizeBugText,
} from "../server/github-bugs.js";

test("bug text is sanitized like GameRev suggestions", () => {
  assert.equal(sanitizeBugText("  hello <script> "), "hello script");
  assert.equal(sanitizeBugText("see [link] javascript:alert(1)"), "see (link) alert(1)");
  assert.equal(parseGithubRepo("guygir/klafi")?.repo, "klafi");
  assert.equal(parseGithubRepo("nopath"), null);
});

test("createGithubBugFromBody follows the GameRev issue flow", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 201,
      async text() {
        return JSON.stringify({ html_url: "https://github.com/guygir/klafi/issues/99" });
      },
    };
  };
  const missing = await createGithubBugFromBody({}, { text: "הכפתור לא עובד" }, {});
  assert.equal(missing.status, 503);

  const honeypot = await createGithubBugFromBody(
    { GITHUB_COMMENTS_TOKEN: "tok", GITHUB_COMMENTS_REPO: "guygir/klafi" },
    { text: "spam", website: "https://bots.test" },
    {},
    { fetchImpl },
  );
  assert.equal(honeypot.ok, true);
  assert.equal(honeypot.issueUrl, "");
  assert.equal(calls.length, 0);

  const empty = await createGithubBugFromBody(
    { GITHUB_COMMENTS_TOKEN: "tok", GITHUB_COMMENTS_REPO: "guygir/klafi" },
    { text: "   " },
    {},
    { fetchImpl },
  );
  assert.equal(empty.status, 400);

  const created = await createGithubBugFromBody(
    { GITHUB_COMMENTS_TOKEN: "tok", GITHUB_COMMENTS_REPO: "guygir/klafi" },
    { text: "הגרף חותך את הניווט", nickname: "גיא", pageUrl: "https://klafi.vercel.app/?view=growth" },
    {},
    { fetchImpl, now: () => 1_700_000_000_000 },
  );
  assert.equal(created.ok, true);
  assert.equal(created.issueUrl, "https://github.com/guygir/klafi/issues/99");
  assert.match(created.headers["Set-Cookie"], new RegExp(BUG_RATE_COOKIE));
  assert.equal(calls.length, 1);
  const payload = JSON.parse(calls[0].init.body);
  assert.match(payload.title, /\[KLAFI bug\]/);
  assert.match(payload.body, /הגרף חותך את הניווט/);
  assert.equal(payload.labels, undefined);

  const limited = await createGithubBugFromBody(
    { GITHUB_COMMENTS_TOKEN: "tok", GITHUB_COMMENTS_REPO: "guygir/klafi" },
    { text: "עוד באג" },
    { cookie: rateCookie([1, 2, 3], { secure: false }) },
    { fetchImpl, now: () => 4 },
  );
  assert.equal(limited.status, 429);
});

test("feature requests reuse the bug flow with their own title tag and type line", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 201, async text() { return JSON.stringify({ html_url: "https://github.com/guygir/klafi/issues/100" }); } };
  };
  assert.equal(reportKind("feature"), "feature");
  assert.equal(reportKind("bug"), "bug");
  assert.equal(reportKind(undefined), "bug");
  assert.equal(reportKind("admin"), "bug");
  assert.equal(reportKind("__proto__"), "bug");
  assert.equal(reportKind(["feature"]), "bug");

  const env = { GITHUB_COMMENTS_TOKEN: "tok", GITHUB_COMMENTS_REPO: "guygir/klafi" };
  const feature = await createGithubBugFromBody(env, { text: "מצב לילה", kind: "feature" }, {}, { fetchImpl, now: () => 5 });
  assert.equal(feature.ok, true);
  const featurePayload = JSON.parse(calls[0].init.body);
  assert.match(featurePayload.title, /^\[KLAFI feature\] מצב לילה/);
  assert.match(featurePayload.body, /Type: Feature request/);
  assert.equal(featurePayload.labels, undefined);

  await createGithubBugFromBody(env, { text: "משהו", kind: "<script>" }, {}, { fetchImpl, now: () => 6 });
  const fallback = JSON.parse(calls[1].init.body);
  assert.match(fallback.title, /^\[KLAFI bug\] /);
  assert.match(fallback.body, /Type: Bug report/);

  // Feature requests share the same 3-per-day budget as bug reports.
  const limited = await createGithubBugFromBody(env, { text: "עוד", kind: "feature" }, { cookie: rateCookie([1, 2, 3], { secure: false }) }, { fetchImpl, now: () => 7 });
  assert.equal(limited.status, 429);
});

test("player name reports open a GitHub issue through the same helper as bugs", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 201, async text() { return JSON.stringify({ html_url: "https://github.com/guygir/klafi/issues/101" }); } };
  };
  assert.equal(correctionReportKind("name"), "name");
  assert.equal(correctionReportKind("source"), "source");
  assert.equal(correctionReportKind("admin"), "other");
  assert.equal(reportKind("name"), "name");

  const missing = await createGithubIssueFromCorrection({}, {
    category: "name",
    details: "שם מדווח: בדיקה פוגענית בטבלה",
    nickname: "גיזפין",
    pagePath: "/?view=growth",
  }, {});
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 503);

  const env = { GITHUB_COMMENTS_TOKEN: "tok", GITHUB_COMMENTS_REPO: "guygir/klafi" };
  const named = await createGithubIssueFromCorrection(env, {
    category: "name",
    details: "שם מדווח: בדיקה פוגענית בטבלה\nכינוי פוגעני",
    nickname: "גיזפין",
    pagePath: "/?view=growth",
  }, {}, { fetchImpl, now: () => 8 });
  assert.equal(named.ok, true);
  assert.equal(named.issueUrl, "https://github.com/guygir/klafi/issues/101");
  const payload = JSON.parse(calls[0].init.body);
  assert.match(payload.title, /^\[KLAFI name\] /);
  assert.match(payload.body, /Type: Player name report/);
  assert.match(payload.body, /שם מדווח: בדיקה פוגענית בטבלה/);
  assert.match(payload.body, /Submitted by: גיזפין/);
  assert.match(payload.body, /Page: https:\/\/klafi\.vercel\.app\/\?view=growth/);

  const cardReport = await createGithubBugFromBody(env, {
    text: "לא דומה בכלל",
    kind: "source",
    nickname: "שחקן 278e",
    cardId: "SET5-06",
    cardTitle: "שמחה רוטמן",
    displayCode: "רגע-06",
    pageUrl: "https://klafi.vercel.app/?view=binder",
  }, {}, { fetchImpl, now: () => 9 });
  assert.equal(cardReport.ok, true);
  const cardPayload = JSON.parse(calls[1].init.body);
  assert.match(cardPayload.title, /^\[KLAFI source\] \(SET5-06\) לא דומה בכלל/);
  assert.match(cardPayload.body, /Card: שמחה רוטמן · רגע-06 · SET5-06/);
});
