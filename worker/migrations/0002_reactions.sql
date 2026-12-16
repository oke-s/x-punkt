-- Reaktionen an Vergaben: höchstens eine pro Person und Vergabe.
CREATE TABLE IF NOT EXISTS reactions (
  point_id TEXT NOT NULL,
  username TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (point_id, username)
);
CREATE INDEX IF NOT EXISTS idx_reactions_point ON reactions(point_id);
