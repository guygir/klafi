/** Home page polls. One vote per player and poll; voting again moves that vote. Delete an entry to close its poll. */
export const POLLS = Object.freeze([
  {
    id: "season-3-reset",
    question: "עונה 3: לאפס את הספירה?",
    hint: "הספירה לרמה. הקלפים נשארים אצלכם בכל מקרה.",
    choices: [
      { id: "reset", label: "מתחילים מחדש" },
      { id: "keep", label: "ממשיכים לספור" },
    ],
  },
  {
    id: "ui-style",
    question: "איזה עיצוב עדיף?",
    hint: "עוד לא ראיתם?",
    choices: [
      { id: "next", label: "החדש" },
      { id: "classic", label: "הקודם" },
    ],
  },
]);

export function validPollVote(pollId, choice) {
  return POLLS.some((poll) => poll.id === pollId && poll.choices.some(({ id }) => id === choice));
}

/** Counts are sent only for polls this player voted in, so results never steer a vote. */
export function publicPolls({ mine = {}, counts = {} } = {}) {
  return POLLS.map((poll) => {
    const vote = poll.choices.some(({ id }) => id === mine[poll.id]) ? mine[poll.id] : null;
    if (!vote) return { ...poll, vote: null };
    const tally = Object.fromEntries(poll.choices.map(({ id }) => [id, Number(counts[poll.id]?.[id]) || 0]));
    return { ...poll, vote, counts: tally, total: Object.values(tally).reduce((sum, count) => sum + count, 0) };
  });
}
