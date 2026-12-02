# Klafi Issues Triage & Approval Matrix (Oct 5 – Nov 29, 2026)

All **13 open GitHub issues** filed on [`guygir/klafi`](https://github.com/guygir/klafi/issues) since October 5, 2026, categorized by type with diagnosed codebase root causes, concrete recommended fixes, and sign-off checkboxes.

> **How to use this file:** Mark `[x]` on **Approve**, **Reject**, or **Defer** for each item (especially Phase 2 product/editorial decisions). Phase 1 bugs are safe reliability fixes; Phase 2 features and editorial changes are gated on your explicit approval.

---

## Category A — Critical Bugs (Missing Cards, Streaks & Session Persistence)

### 1. [#168](https://github.com/guygir/klafi/issues/168) — Pulled card skipped without revealing
- **Opened:** 2026-10-20 · **Reporter:** `uno king 6` · **Page:** `/?view=binder`
- **Original report (HE):** "מדי פעם אני שולף קלף וזה לא מראה לי אותו ופשוט ממשיך הלאה. תגיד לבוט שלך שהוא מיסקן. כבר איזה 5 פעמים קרה לי הייתי צריך ללכת להבין מאיזה סט הגיע הקלף החדש."
- **English summary:** Occasionally pulling a card skips showing the reveal and moves on; happened ~5 times and the player had to hunt through the binder to find the new card.
- **Root cause:**
  - `dropUnknownIdleHead()` in `app/public/app.js` silently pops any queued instance whose `cardId` is missing from `model.byId` and immediately sends it to `/api/idle/seen` without ever displaying the card.
  - `renderWalkoutStage()` assumes `model.byId.get(instance.cardId)` is always defined.
- **Recommended fix (Phase 1.1):** Never silently auto-ack unknown cards. Instead, trigger a live `/api/catalog` refresh before revealing; if still unavailable, keep the instance in queue and show a retry toast rather than skipping it.
- **Decision:** `[ ] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:**

### 2. [#184](https://github.com/guygir/klafi/issues/184) — Opened 5 cards, not all appear in collection
- **Opened:** 2026-11-09 · **Reporter:** Anonymous · **Page:** `/?view=growth`
- **Original report (HE):** "הייי פתחתי חמישה קלפים, לא כל הקלפים מופיעיםםם. זה נוראאאא מבאס מאוד"
- **English summary:** Opened five cards, but not all of them appear in the collection.
- **Root cause:** Two compounding causes:
  1. **Prepared-pull clock skew:** In `openIdleReturnOnce()` / `acknowledgeRevealedPack()` (`app/public/app.js`), if the client clock is slightly ahead of the server clock, a `preparedPull` is revealed locally, `POST /api/idle/settle` does not materialize it yet, and `PREPARED_PULL_NOT_MATERIALIZED` is caught silently — so `/api/idle/seen` is never sent and the card disappears on refresh.
  2. **Duplicate visibility:** Duplicate pulls increment `inventory[cardId]` without clearly showing a `×N` copy count badge on owned binder thumbnails, so opening 5 cards with duplicates looks like cards went missing.
- **Recommended fix (Phase 1.1):** Track server-client clock offset from `state.now`, settle before revealing due prepared pulls (with retry if not yet materialized), and display a clear `×N` badge on owned binder cards when `count > 1`.
- **Decision:** `[ ] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:**

### 3. [#178](https://github.com/guygir/klafi/issues/178) — (Part 2) Special card missing from collection, but counted in achievements/stars
- **Opened:** 2026-10-27 · **Reporter:** `חנה` · **Page:** `/`
- **Original report (HE):** "2. קלף שלא מופיע באוסף, קל לשים לב כי זה קלף 'מיוחד', אבל כן מופיע בהישגים/מספרי כוכבים"
- **English summary:** A pulled/granted "special" card does not appear in the Binder, yet it IS counted in achievements and total star count.
- **Root cause:** `achievements.js` (`collectionStarCount`) sums stars over every `cardId` in `session.inventory` across `allCards`, whereas `app/public/app.js` filters the Binder via `playerCatalog()` (`LIVE_RELEASE_SET_IDS`) and explicitly hides `decisions`, `records`, and `SPECIALS` (`eventOnly`) tabs in `openBinderReleaseIds()` / `renderBinder()`.
- **Recommended fix (Phase 1.1):** Always include owned cards in the Binder catalog regardless of `LIVE_RELEASE_SET_IDS`, show the `מיוחדים` (`SPECIALS`) tab whenever the player owns any `eventOnly` / special-set card (or an active event exposes one), and ensure Binder totals reconcile cleanly with star/achievement counts.
- **Decision:** `[ ] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:**

### 4. [#180](https://github.com/guygir/klafi/issues/180) — 30-day streak reset on day 30
- **Opened:** 2026-10-31 · **Reporter:** `uno king 6` · **Page:** `/`
- **Original report (HE):** "נכנסתי 30 יום רצוף אבל זה התאפס לי היום תתבייש לך"
- **English summary:** Logged in 30 days in a row and the streak reset today.
- **Root cause:** Three issues combine right at day 30–31 (note: streak calendar launched Sept 28, so Oct 28–31 was day 30–31 for early players):
  1. In `app/server/streak-calendar.js`, day 30 → 31 sets `wrapped = true`, `reset = true`, clears `visitStreakClaims`, and visually wipes all 30 checkmarks back to cell 1 — looking identical to a reset.
  2. `app/server/slim-home.js` updates `kalpi_sessions.extras` directly outside `store.withSession()`, creating a write race against concurrent `/api/idle/settle` saves that overwrite full `extras` JSONB.
  3. `loginStreak` (pack opens, read by `achievements.js` & leaderboards) diverges from `visitStreak` (daily visits, shown on the Home flame).
- **Recommended fix (Phase 1.2):** Make `slim-home` visit updates race-safe, preserve continuous streak counting past day 30 (`יום 31 ברצף`, calendar cells `31..60`, no `מחזור 2` label) without discarding unclaimed Day 30 rewards, and align `bestLoginStreak` / achievement streak evaluation with `visitStreak` so daily visitors don't lose their 30-day milestone.
- **Decision:** `[x] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:** Approved — keep counting days continuously (no `מחזור 2`).

### 5. [#178](https://github.com/guygir/klafi/issues/178) (Part 1) & [#183](https://github.com/guygir/klafi/issues/183) — Multi-domain session split & daily collection reset
- **Opened:** 2026-10-27 (`חנה`) & 2026-11-09 (`נעה`)
- **Original reports (HE):**
  - `#178`: "1. להיכנס משני דומיינים שונים - פותח אוסף חדש"
  - `#183`: "אספתי במשך 5 ימים וכל יום התאפסו לי הקלפים באוסף ):"
- **English summary:** Visiting from two different domains opens a new collection; another player collected for 5 days and had their collection reset every day.
- **Root cause:** The guest session token is persisted solely in origin-scoped `localStorage` (`kalpi-alpha-session`). Any alternate domain/alias gets a separate storage bucket, and iOS in-app browsers (WhatsApp/Instagram webviews) or Safari ITP routinely clear `localStorage`.
- **Recommended fix (Phase 1.3):**
  1. Add a canonical host redirect (configure primary domain in `vercel.json` / env) so secondary domains redirect before creating a session.
  2. Mirror the session token in a `SameSite=Lax; Max-Age=31536000` first-party cookie and auto-restore from cookie if `localStorage` was cleared.
  3. Support `?recover=<token>` 1-tap bookmark/recovery links and show a gentle notice in in-app webviews suggesting "Open in Safari/Chrome".
- **Decision:** `[ ] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:**

---

## Category B — UX & Reporting Fixes

### 6. [#181](https://github.com/guygir/klafi/issues/181) — Trade proposal cards are tiny / unreadable; want pop-up enlargement
- **Opened:** 2026-11-09 · **Reporter:** Anonymous · **Page:** `/?view=growth`
- **Original report (HE):** "כשנכנסים להחלפה שמישהו הציע הכל כתוב קטן בטירוף ואני כמעט איך לראות פרטים של הקלף כמו שם נדירות וכו'. אם זה היה כזה קופץ ליהיות גדול זה היה נחמד."
- **English summary:** Proposed trade cards are way too small to read details like name and rarity; wants them to pop up large when tapped.
- **Root cause:** `tradeSideMarkup()` renders mini cards with tiny scaled text and no visible caption or tap-to-enlarge cue; `#trade-notice-dialog` doesn't attach `openCardDialog()` click handlers at all.
- **Recommended fix (Phase 1.4):** Add legible metadata captions (name, party/set, rarity stars at `>= 13px`) under each trade thumbnail, add a visible "הגדלה" zoom cue on the clickable thumbnail, and wire click-to-enlarge on `#trade-notice-dialog` cards too.
- **Decision:** `[ ] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:**

### 7. [#138](https://github.com/guygir/klafi/issues/138) — Portrait "doesn't look like them" (+ missing Card ID in source reports)
- **Opened:** 2026-10-05 · **Reporter:** `שחקן 278e` · **Page:** `/?view=binder`
- **Original report (HE):** "לא דומה"
- **English summary:** Portrait doesn't resemble the politician — **but the GitHub issue has no card ID**, making it impossible to know which card was reported.
- **Root cause:** `submitCorrectionReport()` in `app/public/app.js` sends `{ text: details, kind, nickname, pageUrl }` to `/api/bugs` and omits `report.cardId` and `subject.label`.
- **Recommended fix (Phase 1.5):** Pass `cardId`, `cardTitle`, and `displayCode` from `submitCorrectionReport()` to `/api/bugs` and render them in the GitHub issue header/footer (`app/server/github-bugs.js`). Check Postgres `kalpi_reports` for `#138`'s original `card_id` if still stored in Studio reports.
- **Decision:** `[x] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:** Confirmed: cardId, cardTitle, and displayCode are now sent on card-specific reports.

---

## Category C — Editorial & Content Decisions (Require Your Sign-Off)

### 8. [#182](https://github.com/guygir/klafi/issues/182) — Simcha Rothman quote (`SET5-06`) that he denies saying
- **Opened:** 2026-11-09 · **Reporter:** `שחקן 01eb` · **Page:** `/?view=binder`
- **Original report (HE):** "לדעתי לא ראוי לשים ציטוט כל-כך גרוע כשהוא מתכחש לזה שהציטוט נאמר. ראה מקורות שלכם. זה נותן הרגשה של לעומתיות .לא חסר לשימחה רוטמן ציטוטים פרובוקטיביים מצולמים/שהוא מודה בהם שאפשר להשתמש בהם"
- **English summary:** Inappropriate to ship a severe quote Rothman denies saying when he has plenty of filmed/admitted provocative quotes.
- **Root cause:** `SET5-06` (`docs/intake/research/set5-wip-pool.json`) uses the closed-meeting Huwara remark (which he denied, though a July 2026 court dismissed his libel suit against N12). Furthermore, raw internal English editor notes ("Preserve all of this in metadata") are exposed in `body`/`context`, and `SET5-21` ships with `"Source pending"`.
- **Recommended fix (Phase 2):**
  - **Option 1 (Recommended):** Replace `SET5-06`'s quote with Rothman's filmed, undisputed Sept 2023 Supreme Court hearing quote already researched in `app/data/studio-content.json` (`"אליטה אוליגרכית... שומרת על זכויותיה בעיקר."`, ynet source), and clean up leaked English metadata across Set 5 (`SET5-21`, etc.).
  - **Option 2:** Keep `SET5-06`, but replace the leaked English note with clear Hebrew legal context noting both his denial and the July 2026 court ruling.
- **Decision:** `[ ] Approve (Option 1 — Replace)` · `[x] Approve (Option 2 — Keep for now)` · `[ ] Reject` · `[ ] Defer`
- **Notes:** Keep `SET5-06` quote for now; internal English editorial notes & `"Source pending"` stripped from player-facing copy.

### 9. [#185](https://github.com/guygir/klafi/issues/185) & [#186](https://github.com/guygir/klafi/issues/186) — Missing parties & small repeated MK roster (e.g., Miri Regev)
- **Opened:** 2026-11-10 & 2026-11-11 · **Reporters:** Anonymous · **Page:** `/?view=binder`
- **Original reports (HE):**
  - `#185`: "חסר מפלגות כמו שרשרת ץף וכו'" (likely mobile typos/autocorrect for familiar party names/letters missing from the merged 2026 lists)
  - `#186`: "קצת מוזר לי שאין 120 חברי כנסת אלה זה כמות די קטנה שקיבלה מלא קלפים לכל אחד בעיקר מירי רגב"
- **English summary:** Missing familiar parties and too few unique MKs (heavy repetition on figures like Netanyahu [6 cards] and Miri Regev [3 cards] while some parties have only 2 cards).
- **Root cause:** Current live pullable pool has 50 cards across 14 projected 2026 lists (e.g. Yesh Atid merged into `BYD`, Labor/Meretz into `DEM`, Hadash-Ta'al/Balad into `JNT`), with no roster-diversity constraint on Set 5.
- **Recommended fix (Phase 2 + Phase 3):**
  1. Add clear party list descriptions/aliases where lists merged, and verify party register completeness in `studio-content.json`.
  2. Enforce a **roster coverage balancer** in the Phase 3 automated daily scraper & weekly set composer so MKs and parties with 0–1 cards are surfaced first and repeat speakers are capped per set.
- **Decision:** `[ ] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:**

---

## Category D — Gameplay & Economy Feature Requests (Require Your Sign-Off)

### 10. [#189](https://github.com/guygir/klafi/issues/189) — Rewards for completing achievements
- **Opened:** 2026-11-23 · **Reporter:** Anonymous · **Page:** `/?view=growth`
- **Original report (HE):** "שיהיה פרס על השלמת השגים אחרת זה סתם לא משמעותי"
- **English summary:** Completing achievements should grant a real reward, otherwise they feel meaningless.
- **Root cause:** `app/server/achievements.js` stamps `earnedAt` and renders medallions, but grants zero tangible reward.
- **Recommended fix (Phase 2):** Add server-authoritative claimable achievement rewards by tier (`simple` = 1 bonus pull, `medium` = 1 Uncommon+ bonus pull, `hard` = 1 Rare bonus pull) via a new `POST /api/rewards/achievement` endpoint (mirroring `/api/rewards/level`), with a "קבלת פרס" claim button on earned badges in `renderAchievements()`.
- **Decision:** `[x] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:** Easy (`simple`) = 1★ Common, Medium = 2★ Uncommon, Hard = 3★ Rare. One-tap claim button, trigger once only.

### 11. [#187](https://github.com/guygir/klafi/issues/187) — Incentivize trading (empty trade market)
- **Opened:** 2026-11-17 · **Reporter:** Anonymous · **Page:** `/?view=growth`
- **Original report (HE):** "תוסיפו פיצר שמעודד החלפות כי עכשיו השוק החלפות רוק כמעט תמיד"
- **English summary:** Add a feature that encourages trading because the trade market is almost always empty.
- **Root cause:** Players are limited to **1 open offer at a time** (`ACTIVE_TRADE_EXISTS` in `store.js`/`postgres-store.js`), offers expire without nudges, and there is no tangible bonus or match discovery prompt for posting duplicates.
- **Recommended fix (Phase 2):**
  1. Raise the open trade offer cap per player from **1 → 3** so the market stays populated.
  2. Anti-dupe protection: unlock trading permanently once a player reaches **≥15 distinct cards**.
  3. Add a **Weekly Trade Bonus**: completing your first trade of the Jerusalem week grants 1 bonus pull (server-tracked via `tradeBonusWeek`).
  4. Surface a smart **"החלפה מהירה" / "התאמה זמינה"** callout + 1-tap "הציעו כפול" button.
- **Decision:** `[x] Approve` · `[ ] Reject` · `[ ] Defer`
- **Notes:** Cap raised to 3; permanent unlock at ≥15 distinct cards implemented.

### 12. [#179](https://github.com/guygir/klafi/issues/179) — Option not to add a pulled card to your collection
- **Opened:** 2026-10-28 · **Reporter:** Anonymous · **Page:** `/`
- **Original report (HE):** "שיהיה אפשרות לא להוסיף את הקלף לאוסף שלך"
- **English summary:** Give players an option not to add a pulled card to their collection (likely because they dislike a politician or already have duplicates).
- **Root cause:** Every revealed card is automatically credited into `inventory` with no way to decline/recycle it.
- **Recommended fix (Phase 2):** Add a server-authoritative **duplicate-only "מחזור כפול" (Recycle Duplicate)** action (`owned > 1`, protecting last copy, numbered copies, and copies reserved in open trades): recycling 3 duplicates grants 1 bonus pull into the warehouse. No "remove / opt-out of card" action.
- **Decision:** `[ ] Approve` · `[x] Reject` · `[ ] Defer`
- **Notes:** Removed per Guy's review.

---

## Summary Checklist

- **Phase 1 (Bugs, UX & Reporting — recommended immediate execution):** `#168`, `#184`, `#178` (pts 1 & 2), `#180`, `#183`, `#181`, `#138` (card ID reporting)
- **Phase 2 (Editorial & Features — gated on checkboxes above):** `#182`, `#185`, `#186`, `#189`, `#187`, `#179`
- **Phase 3 (Automated Card-Generation Pipeline):** Daily scrape + LLM quote extraction → Studio Checkpoint 1 (Quote Queue) → Weekly set composer + per-week configurable art generation (API + Vercel Blob) → Studio Checkpoint 2 (Contact Sheet & Publish Set)
