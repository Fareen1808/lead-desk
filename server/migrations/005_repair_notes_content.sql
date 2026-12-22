-- Restore legacy note content without overwriting newer notes.
UPDATE notes
SET content = body
WHERE content IS NULL;