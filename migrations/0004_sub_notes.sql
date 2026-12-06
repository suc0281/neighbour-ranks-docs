-- A note can be part of another note (one level deep). It then shows under that note in the
-- dashboard and follows that note's access settings on the public site.
ALTER TABLE notes ADD COLUMN parent_id TEXT REFERENCES notes(id) ON DELETE SET NULL;
CREATE INDEX notes_parent ON notes(parent_id);
