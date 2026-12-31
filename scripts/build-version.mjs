/**
 * Automatic player-facing version label, derived at build time. No manual bump.
 * Season 1 was v1.<PR number>; from the Season 2 launch PR on it was v2.<PRs since that launch>;
 * from the January 2027 launch PR on it is v3.0.<PRs since that launch> (v3.0.0 at launch).
 * Order: the PR number in VERCEL_GIT_COMMIT_MESSAGE (squash or merge commit on main), the preview's
 * VERCEL_GIT_PULL_REQUEST_ID, the highest "(#NNN)" in the local git log, else null
 * (the client then keeps its baked HEARD_YOU_VERSION).
 */
import { execFileSync } from "node:child_process";

/** "(#NNN)" from squash merges, "Merge pull request #NNN" from merge commits. */
const PR_REF = /\(#(\d{1,6})\)|^Merge pull request #(\d{1,6})\b/gm;
/** The Season 2 launch PR: the label there reads v2.0. */
export const SEASON_2_FIRST_PR = 192;
/** The January 2027 launch PR (set 13, packs of three, prestige): the label there reads v3.0.0. */
export const V3_FIRST_PR = 209;

export function versionLabel(pr) {
  if (pr >= V3_FIRST_PR) return `v3.0.${pr - V3_FIRST_PR}`;
  return pr >= SEASON_2_FIRST_PR ? `v2.${pr - SEASON_2_FIRST_PR}` : `v1.${pr}`;
}

export function highestPrRef(text) {
  let best = 0;
  for (const match of String(text || "").matchAll(PR_REF)) best = Math.max(best, Number(match[1] || match[2]));
  return best || null;
}

export function deriveVersion({ env = process.env, gitLog = null } = {}) {
  const fromMessage = highestPrRef(env.VERCEL_GIT_COMMIT_MESSAGE);
  if (fromMessage) return { version: versionLabel(fromMessage), source: "commit-message" };
  const prId = Number(env.VERCEL_GIT_PULL_REQUEST_ID);
  if (Number.isInteger(prId) && prId > 0) return { version: versionLabel(prId), source: "pull-request-id" };
  const log = gitLog ?? readGitLog();
  const fromLog = highestPrRef(log);
  if (fromLog) return { version: versionLabel(fromLog), source: "git-log" };
  return { version: null, source: "fallback" };
}

function readGitLog() {
  try {
    return execFileSync("git", ["log", "-n", "300", "--format=%s"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

/** Writes the label into index.html's <meta name="klafi-version"> (empty = client fallback). */
export function stampIndexHtml(html, version) {
  if (!version) return html;
  return html.replace(/<meta name="klafi-version" content="[^"]*" \/>/, `<meta name="klafi-version" content="${version}" />`);
}
