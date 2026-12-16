-- Mitglieder pro Kategorie. Bestehende Kategorien bekommen alle heutigen Nutzer.
CREATE TABLE IF NOT EXISTS members (
  category_id TEXT NOT NULL,
  username TEXT NOT NULL,
  added_by TEXT NOT NULL DEFAULT '',
  added_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (category_id, username)
);
INSERT OR IGNORE INTO members (category_id, username)
  SELECT c.id, u.username FROM categories c CROSS JOIN users u;
