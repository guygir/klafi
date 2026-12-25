-- One row per player per poll: the primary key is what makes it one vote each.
CREATE TABLE IF NOT EXISTS kalpi_poll_votes (
  poll_id TEXT NOT NULL,
  session_token TEXT NOT NULL REFERENCES kalpi_sessions(token) ON DELETE CASCADE,
  choice TEXT NOT NULL,
  voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (poll_id, session_token)
);
