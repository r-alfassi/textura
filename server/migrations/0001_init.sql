-- Brand server schema. Every table that holds a business's material is keyed
-- by business_id, and the server only ever reads a business the signed-in
-- user is a member of.

CREATE TABLE businesses (
  id TEXT PRIMARY KEY,                -- short slug, e.g. 'corner-bakery'
  name TEXT NOT NULL,
  instagram TEXT,
  language TEXT NOT NULL DEFAULT 'he',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per Google account that has signed in. id is Google's stable 'sub'.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT
);

CREATE TABLE members (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, business_id)
);

-- Only invited emails can sign in. An invite becomes a membership the first
-- time that Google account signs in.
CREATE TABLE invites (
  email TEXT NOT NULL COLLATE NOCASE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  accepted_at TEXT,
  PRIMARY KEY (email, business_id)
);

-- The business's own material: voice encoding, reader notes, brand story,
-- published examples, format notes.
CREATE TABLE brand_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('voice', 'audience', 'story', 'example', 'format_note')),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, kind, slug)
);

-- Feedback the content manager gave on purpose, in her own words.
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  author_id TEXT REFERENCES users(id),
  quote TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('rule', 'preference', 'praise', 'check')),
  about TEXT NOT NULL,
  applies_to TEXT NOT NULL DEFAULT 'all',   -- comma-separated formats, or 'all'
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'replaced')),
  replaced_by INTEGER REFERENCES feedback(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX feedback_business ON feedback (business_id, status);

-- Lessons inferred from her edits. Hypotheses until confirmed.
CREATE TABLE edit_lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  author_id TEXT REFERENCES users(id),
  draft_ref TEXT NOT NULL,
  before_text TEXT NOT NULL,
  after_text TEXT NOT NULL,
  lesson TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'hypothesis' CHECK (status IN ('hypothesis', 'confirmed', 'rejected')),
  times_seen INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX edit_lessons_business ON edit_lessons (business_id, status);

-- Which tool was called by whom, for support. No content is stored here.
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT,
  user_id TEXT,
  tool TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
