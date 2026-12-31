import assert from "node:assert/strict";
import test from "node:test";
import { SEASON_2_FIRST_PR, V3_FIRST_PR, deriveVersion, highestPrRef, stampIndexHtml, versionLabel } from "../../scripts/build-version.mjs";

test("version: squash-merge commit message wins", () => {
  assert.deepEqual(deriveVersion({ env: { VERCEL_GIT_COMMIT_MESSAGE: "Heard-you invite line (#158)", VERCEL_GIT_PULL_REQUEST_ID: "3" }, gitLog: "x (#200)" }), { version: "v1.158", source: "commit-message" });
});
test("version: preview falls back to the PR id", () => {
  assert.deepEqual(deriveVersion({ env: { VERCEL_GIT_COMMIT_MESSAGE: "wip", VERCEL_GIT_PULL_REQUEST_ID: "159" }, gitLog: "" }), { version: "v1.159", source: "pull-request-id" });
});
test("version: then the highest (#NNN) in git log, then client fallback", () => {
  assert.deepEqual(deriveVersion({ env: {}, gitLog: "a (#99)\nb (#157)\nc (#12)" }), { version: "v1.157", source: "git-log" });
  assert.deepEqual(deriveVersion({ env: { VERCEL_GIT_PULL_REQUEST_ID: "" }, gitLog: "no refs" }), { version: null, source: "fallback" });
  assert.equal(highestPrRef("Revert \"x (#150)\" (#151)"), 151);
});
test("version: merge commits count too, so production does not fall back to an old squash PR", () => {
  assert.deepEqual(
    deriveVersion({ env: { VERCEL_GIT_COMMIT_MESSAGE: "Merge pull request #195 from guygir/fix/studio-dau" }, gitLog: "x (#188)" }),
    { version: "v2.3", source: "commit-message" },
  );
  assert.equal(highestPrRef("Merge pull request #196 from guygir/x\nOld squash (#188)"), 196);
  assert.equal(highestPrRef("Fixes the Merge pull request #9 wording"), null);
});
test("version: Season 2 starts at v2.0 on its launch PR", () => {
  assert.equal(versionLabel(SEASON_2_FIRST_PR - 1), `v1.${SEASON_2_FIRST_PR - 1}`);
  assert.equal(versionLabel(SEASON_2_FIRST_PR), "v2.0");
  assert.equal(versionLabel(SEASON_2_FIRST_PR + 4), "v2.4");
  assert.deepEqual(deriveVersion({ env: { VERCEL_GIT_PULL_REQUEST_ID: String(SEASON_2_FIRST_PR) }, gitLog: "" }), { version: "v2.0", source: "pull-request-id" });
});
test("version: the January 2027 launch PR reads v3.0.0, and later PRs count up from it", () => {
  assert.equal(versionLabel(V3_FIRST_PR - 1), `v2.${V3_FIRST_PR - 1 - SEASON_2_FIRST_PR}`);
  assert.equal(versionLabel(V3_FIRST_PR), "v3.0.0");
  assert.equal(versionLabel(V3_FIRST_PR + 2), "v3.0.2");
});
test("version: stamps only the meta tag", () => {
  const html = '<head>\n  <meta name="klafi-version" content="" />\n  <script src="/app.js?v=abc"></script>';
  const out = stampIndexHtml(html, "v1.160");
  assert.match(out, /<meta name="klafi-version" content="v1\.160" \/>/);
  assert.match(out, /app\.js\?v=abc/, "asset ?v= untouched");
  assert.equal(stampIndexHtml(html, null), html);
});
