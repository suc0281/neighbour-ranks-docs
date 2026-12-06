-- Notes written as plain text (or simple Markdown) in the dashboard or pushed as .md/.txt.
-- The page is generated from source_text; the original text is kept so it can be edited.
ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'html' CHECK (kind IN ('html','text'));
ALTER TABLE notes ADD COLUMN source_text TEXT;
