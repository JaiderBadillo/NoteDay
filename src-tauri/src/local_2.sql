CREATE TABLE folders (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT,
  deleted_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE notes ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE notes ADD COLUMN folder_id TEXT;
ALTER TABLE notes ADD COLUMN trashed_at TEXT;
-- JSON of the synced fields as the server last had them, to tell which side changed what.
ALTER TABLE notes ADD COLUMN base TEXT;
-- Images now live inside the text.
UPDATE notes SET body = body || char(10, 10) || '![](images/' || substr(image_path, length(user_id) + 2) || ')'
  WHERE image_path IS NOT NULL;
UPDATE notes SET base = json_object('title', title, 'body', body, 'folder_id', NULL, 'trashed_at', NULL)
  WHERE dirty = 0;
UPDATE notes SET image_path = NULL, dirty = 1 WHERE image_path IS NOT NULL;
