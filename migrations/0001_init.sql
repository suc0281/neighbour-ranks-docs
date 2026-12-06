-- People who can sign in to the dashboard.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

-- Personal tokens for the CLI and Claude.
CREATE TABLE api_tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);

-- Folders exist on their own so an empty folder can be created.
-- path has no leading or trailing slash: "audit", "clients/durabuilt".
CREATE TABLE folders (
  path                  TEXT PRIMARY KEY,
  default_visibility    TEXT NOT NULL DEFAULT 'public',
  default_password_hash TEXT,
  created_at            INTEGER NOT NULL
);

-- One row per note. path = folder_path + "/" + slug (or just slug at the root).
CREATE TABLE notes (
  id              TEXT PRIMARY KEY,
  path            TEXT NOT NULL UNIQUE,
  folder_path     TEXT NOT NULL DEFAULT '',
  slug            TEXT NOT NULL,
  title           TEXT NOT NULL,
  entry           TEXT NOT NULL DEFAULT 'index.html',
  file_count      INTEGER NOT NULL DEFAULT 1,
  total_size      INTEGER NOT NULL DEFAULT 0,
  visibility      TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','password','private')),
  password_hash   TEXT,
  noindex         INTEGER NOT NULL DEFAULT 1,
  current_version INTEGER NOT NULL DEFAULT 1,
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX notes_folder ON notes(folder_path);

-- File contents. Text is stored as-is, binary files as base64.
CREATE TABLE files (
  note_id      TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  version      INTEGER NOT NULL,
  path         TEXT NOT NULL,
  content_type TEXT NOT NULL,
  encoding     TEXT NOT NULL CHECK (encoding IN ('utf8','base64')),
  size         INTEGER NOT NULL,
  sha256       TEXT NOT NULL,
  body         TEXT NOT NULL,
  PRIMARY KEY (note_id, version, path)
);
