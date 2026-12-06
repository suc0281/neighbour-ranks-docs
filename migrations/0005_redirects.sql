-- Old addresses of notes that were moved or renamed, so links to them keep working.
CREATE TABLE redirects (
  path       TEXT PRIMARY KEY,
  note_id    TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX redirects_note ON redirects(note_id);
