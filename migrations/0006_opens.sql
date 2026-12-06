-- "Opened" alerts: a switch per note (off by default) and a record of each open while it is on.
ALTER TABLE notes ADD COLUMN notify INTEGER NOT NULL DEFAULT 0;
CREATE TABLE opens (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id  TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  at       INTEGER NOT NULL,
  country  TEXT,
  device   TEXT,
  seen     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX opens_note ON opens(note_id, at);
CREATE INDEX opens_unseen ON opens(seen);
