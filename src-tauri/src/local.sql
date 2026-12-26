CREATE TABLE notes (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  image_path TEXT,
  conflict_of TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE images (
  path TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  data_url TEXT NOT NULL,
  uploaded INTEGER NOT NULL
);
