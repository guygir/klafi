/**
 * UI Next: the game's layout. Players who prefer the previous one can switch, per device.
 *   /?ui=classic  previous layout (remembered on this device)
 *   /?ui=next     back to this one
 * It only rearranges and re-labels controls app.js already owns. Every action goes through the original
 * button or select, so there is one source of truth and no game logic in this file.
 */
(() => {
  const KEY = "klafi-ui";
  const asked = new URLSearchParams(location.search).get("ui");
  let choice = asked;
  try {
    if (asked === "next" || asked === "classic") localStorage.setItem(KEY, asked);
    else choice = localStorage.getItem(KEY);
  } catch { /* private mode: the query string still works */ }
  if (choice === "classic") return;

  document.documentElement.dataset.ui = "next";

  const $ = (selector, root = document) => root.querySelector(selector);
  const make = (html) => {
    const template = document.createElement("template");
    template.innerHTML = html.trim();
    return template.content.firstElementChild;
  };
  const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
  const watch = (node, options, run) => {
    if (!node) return;
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; run(); });
    }).observe(node, options);
    run();
  };

  /* Header: rarely used tools move into one labelled menu. The disclosure stays in sight. */
  function buildMenu() {
    const items = [
      ["#level-avatar-button", "הפרופיל שלי", icon('<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-4.3 3.7-6.5 7.5-6.5s6.7 2.2 7.5 6.5"/>')],
      ["#level-streak", "לוח הפרסים", icon('<rect x="4" y="5.5" width="16" height="15" rx="2"/><path d="M4 10h16M8.5 3v4.5M15.5 3v4.5M9 15l2.2 2.2L15.5 13"/>')],
      ["#sound-toggle"],
      ["#leaf-toggle"],
      ["#home-enable-notify", "התראות", icon('<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4"/>')],
      ["#replay-tips", "איך משחקים", icon('<circle cx="12" cy="12" r="9"/><path d="M9.4 9.4a2.7 2.7 0 1 1 3.9 2.4c-.9.5-1.3 1-1.3 2M12 17v.1"/>')],
      ["#open-heard-you", "מה חדש"],
      ["#open-bug-report", "דיווח באג"],
      ["#open-feature-request", "בקשת פיצ׳ר"],
      ["#open-advocacy", "גילוי נאות"],
    ];
    const menu = make(`<dialog id="next-menu" class="next-menu" aria-labelledby="next-menu-title">
      <div class="next-menu-head"><h2 id="next-menu-title">תפריט</h2><button type="button" class="next-menu-close" aria-label="סגירה">${icon('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div>
      <div class="next-menu-list"></div>
      <a class="next-menu-classic" href="/?ui=classic">חזרה לעיצוב הקודם</a>
    </dialog>`);
    const list = $(".next-menu-list", menu);
    const fill = () => {
      list.replaceChildren(...items.flatMap(([selector, label, picture]) => {
        const source = $(selector);
        if (!source || source.hidden) return [];
        const row = make(`<button type="button"><span class="next-menu-icon"></span><span></span></button>`);
        if (picture) row.firstElementChild.innerHTML = picture;
        const shown = !picture && [...source.querySelectorAll("svg")].find((svg) => !svg.hidden);
        if (shown) row.firstElementChild.append(shown.cloneNode(true));
        row.lastElementChild.textContent = label || source.getAttribute("aria-label") || source.textContent.trim();
        row.addEventListener("click", () => { menu.close(); source.click(); });
        return [row];
      }));
    };
    const open = make(`<button type="button" class="next-menu-open" aria-haspopup="dialog" aria-label="תפריט">${icon('<path d="M4 7h16M4 12h16M4 17h16"/>')}</button>`);
    open.addEventListener("click", () => { fill(); menu.showModal(); });
    $(".next-menu-close", menu).addEventListener("click", () => menu.close());
    menu.addEventListener("click", (event) => { if (event.target === menu) menu.close(); });
    $(".masthead-row").append(open);
    $("#app").append(menu);

    const disclosure = make('<button type="button" class="next-disclosure" aria-haspopup="dialog">גילוי נאות</button>');
    disclosure.addEventListener("click", () => $("#open-advocacy").click());
    $(".masthead-brand").append(disclosure);
    $(".wordmark").prepend(make('<img class="next-box" src="/klafi-box.webp" width="33" height="44" alt="">'));
  }

  /* Today: waiting packs rise out of the ballot-box slot. One per waiting pack, up to five. */
  function buildStage() {
    const stage = make('<div class="next-stage"></div>');
    const grid = $("#home-view .home-grid");
    grid.before(stage);
    stage.append(grid, $("#home-view .action-dock"));
    const fan = make('<div class="next-fan" aria-hidden="true"></div>');
    $("#home-view .pack-plinth").append(fan, make('<div class="next-slot" aria-hidden="true"></div>'));
    const store = make('<div class="next-store"><span class="next-store-dots" aria-hidden="true"></span><span class="next-store-label"></span></div>');
    $("#pack-sets").before(store);

    let painted = null;
    watch($("#home-view"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] }, () => {
      const text = $("#idle-storage").textContent;
      if (text === painted) return;
      painted = text;
      // "packs/room full", written by renderHome in app.js.
      const [, packs, room, full] = (text.match(/(\d+)\s*\/\s*(\d+)(\s*full)?/) || []).map((part) => (/^\d+$/.test(part) ? Number(part) : part));
      const known = room > 0;
      const openings = known ? packs : 0;
      store.hidden = !known;
      const shown = Math.max(1, Math.min(5, openings));
      stage.classList.toggle("is-empty", openings === 0);
      fan.replaceChildren(...Array.from({ length: shown }, (_, index) => {
        const pack = make('<img src="/packrip/pack-closed.webp" alt="">');
        pack.style.setProperty("--i", index - (shown - 1) / 2);
        return pack;
      }));
      if (!known) return;
      $(".next-store-dots", store).replaceChildren(...Array.from({ length: room }, (_, index) => make(`<i class="${full || index < packs ? "on" : ""}"></i>`)));
      $(".next-store-label", store).textContent = full
        ? packs > room ? `המאגר מלא · ועוד ${packs - room}` : "המאגר מלא"
        : packs > room ? `${packs} חבילות` : `${packs} מתוך ${room} חבילות`;
    });
  }

  /* Achievements: rewards ready to collect come first. */
  function sortRewards() {
    const grid = $("#achievement-grid");
    watch(grid, { childList: true }, () => {
      const cards = [...grid.children];
      const ready = cards.filter((card) => $("[data-claim-achievement]", card));
      if (ready.length && ready.some((card, index) => cards[index] !== card)) grid.prepend(...ready);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    buildMenu();
    buildStage();
    sortRewards();
  });
})();
