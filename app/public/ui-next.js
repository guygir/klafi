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
      ["#sound-toggle"],
      ["#leaf-toggle"],
      ["#home-enable-notify", "התראות"],
      ["#replay-tips", "איך משחקים"],
      ["#open-heard-you", "מה חדש"],
      ["#open-bug-report", "דיווח באג"],
      ["#open-feature-request", "בקשת פיצ׳ר"],
      ["#open-advocacy", "גילוי נאות"],
    ];
    const menu = make(`<dialog id="next-menu" class="next-menu" aria-labelledby="next-menu-title">
      <div class="next-menu-head"><h2 id="next-menu-title">עוד</h2><button type="button" class="next-menu-close" aria-label="סגירה">${icon('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div>
      <div class="next-menu-list"></div>
      <a class="next-menu-classic" href="/?ui=classic">חזרה לעיצוב הקודם</a>
    </dialog>`);
    const list = $(".next-menu-list", menu);
    const fill = () => {
      list.replaceChildren(...items.flatMap(([selector, label]) => {
        const source = $(selector);
        if (!source || source.hidden) return [];
        const row = make(`<button type="button"><span class="next-menu-icon"></span><span></span></button>`);
        const shown = [...source.querySelectorAll("svg")].find((svg) => !svg.hidden);
        if (shown) row.firstElementChild.append(shown.cloneNode(true));
        row.lastElementChild.textContent = label || source.getAttribute("aria-label") || source.textContent.trim();
        row.addEventListener("click", () => { menu.close(); source.click(); });
        return [row];
      }));
    };
    const open = make(`<button type="button" class="next-menu-open" aria-haspopup="dialog" aria-label="עוד אפשרויות">${icon('<path d="M4 7h16M4 12h16M4 17h16"/>')}</button>`);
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

  /* Today: waiting packs rise out of the ballot-box slot. One pack per waiting card, up to five. */
  function buildStage() {
    const stage = make('<div class="next-stage"></div>');
    const grid = $("#home-view .home-grid");
    grid.before(stage);
    stage.append(grid, $("#home-view .action-dock"));
    const fan = make('<div class="next-fan" aria-hidden="true"></div>');
    $("#home-view .pack-plinth").append(fan, make('<div class="next-slot" aria-hidden="true"></div>'));
    const store = make('<div class="next-store"><span class="next-store-dots" aria-hidden="true"></span><span class="next-store-label"></span></div>');
    $("#home-view .today-open-copy").append(store);

    let painted = -1;
    watch($("#home-view"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] }, () => {
      const [have, room] = ($("#idle-storage").textContent.match(/(\d+)\s*\/\s*(\d+)/) || []).slice(1).map(Number);
      const known = Number.isFinite(have) && room > 0;
      store.hidden = !known;
      const count = known ? have : 0;
      if (count === painted) return;
      painted = count;
      const shown = Math.max(1, Math.min(5, count));
      stage.classList.toggle("is-empty", count === 0);
      fan.replaceChildren(...Array.from({ length: shown }, (_, index) => {
        const pack = make('<img src="/packrip/pack-closed.webp" alt="">');
        pack.style.setProperty("--i", index - (shown - 1) / 2);
        return pack;
      }));
      if (!known) return;
      $(".next-store-dots", store).replaceChildren(...Array.from({ length: room }, (_, index) => make(`<i class="${index < count ? "on" : ""}"></i>`)));
      $(".next-store-label", store).textContent = count > room ? `המאגר מלא · ועוד ${count - room}` : count === room ? "המאגר מלא" : `${count} מתוך ${room} במאגר`;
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
