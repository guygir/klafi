/** Home page polls. The server owns the questions, the one-vote rule and the counts. */
export function pollPercents(choices, counts = {}) {
  const total = choices.reduce((sum, { id }) => sum + (Number(counts[id]) || 0), 0);
  if (!total) return Object.fromEntries(choices.map(({ id }) => [id, 0]));
  let left = 100;
  return Object.fromEntries(choices.map(({ id }, index) => {
    const share = index === choices.length - 1 ? left : Math.min(left, Math.round(((Number(counts[id]) || 0) / total) * 100));
    left -= share;
    return [id, share];
  }));
}

export function createPolls({ root, request, onError }) {
  let polls = [];
  let sending = false;

  const line = (tag, className, text = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  // Every poll has the same four rows, voted or not, so neighbouring cards always line up.
  function pollNode(poll) {
    const box = line("div", "home-poll");
    const title = line("h3", "home-poll-title", poll.question);
    title.id = `home-poll-${poll.id}`;
    box.setAttribute("role", "group");
    box.setAttribute("aria-labelledby", title.id);
    const hint = line("p", "home-poll-note", poll.hint);
    if (poll.id === "ui-style") {
      const isNext = document.documentElement.dataset.ui === "next";
      const peek = line("a", "home-poll-peek", isNext ? "הצצה לעיצוב הקודם" : "הצצה לעיצוב החדש");
      peek.href = isNext ? "/?ui=classic" : "/?ui=next";
      hint.append(" ", peek);
    }
    const row = line("div", "home-poll-choices");
    const percents = poll.vote ? pollPercents(poll.choices, poll.counts) : null;
    for (const choice of poll.choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.poll = poll.id;
      button.dataset.choice = choice.id;
      button.setAttribute("aria-pressed", String(poll.vote === choice.id));
      button.append(line("span", "", choice.label));
      if (percents) {
        button.style.setProperty("--share", `${percents[choice.id]}%`);
        button.append(line("b", "", `${percents[choice.id]}%`));
      }
      row.append(button);
    }
    const votes = poll.total === 1 ? "הצבעה אחת" : `${poll.total} הצבעות`;
    box.append(title, hint, row, line("p", "home-poll-note", poll.vote ? `${votes}. אפשר לשנות.` : "התוצאות יוצגו אחרי ההצבעה."));
    return box;
  }

  function paint() {
    const list = line("div", "home-poll-list");
    list.append(...polls.map(pollNode));
    root.replaceChildren(line("h2", "home-polls-title", "סקרים"), list);
    root.hidden = !polls.length;
  }

  root.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-choice]");
    if (!button || sending || button.getAttribute("aria-pressed") === "true") return;
    const { poll: pollId, choice } = button.dataset;
    sending = true;
    root.setAttribute("aria-busy", "true");
    try {
      polls = (await request("/api/polls/vote", {
        method: "POST",
        skipCatalog: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pollId, choice }),
      })).polls;
      paint();
      root.querySelector(`button[data-poll="${pollId}"][data-choice="${choice}"]`)?.focus({ preventScroll: true });
    } catch {
      onError();
    } finally {
      sending = false;
      root.removeAttribute("aria-busy");
    }
  });

  return {
    async load() {
      try {
        polls = (await request("/api/polls", { skipCatalog: true })).polls || [];
        paint();
      } catch { /* The polls are an extra: without them home stays as it was. */ }
    },
  };
}
