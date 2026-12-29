-- Adds the 'method_note' kind (how this business's posts are made: what to
-- ask in discovery, which credit to give, what to check) and platform admins,
-- who can open new businesses. SQLite can't change a CHECK constraint, so
-- brand_docs is rebuilt; nothing references it.

CREATE TABLE brand_docs_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('voice', 'audience', 'story', 'example', 'format_note', 'method_note')),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, kind, slug)
);
INSERT INTO brand_docs_new (id, business_id, kind, slug, title, body, source, version, updated_by, updated_at)
  SELECT id, business_id, kind, slug, title, body, source, version, updated_by, updated_at FROM brand_docs;
DROP TABLE brand_docs;
ALTER TABLE brand_docs_new RENAME TO brand_docs;

-- Google accounts that may open a new business and invite its first owner.
CREATE TABLE admins (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
