-- Days are 'YYYY-MM-DD' and times 'HH:MM', always the user's own clock, never UTC.
CREATE TABLE categories (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  color INTEGER NOT NULL,
  deleted_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE tasks (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  due_date TEXT,
  start_time TEXT,
  end_time TEXT,
  category_id TEXT,
  note_id TEXT,
  done_at TEXT,
  deleted_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE routines (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  category_id TEXT,
  start_time TEXT,
  end_time TEXT,
  repeat TEXT NOT NULL,
  weekdays INTEGER NOT NULL,
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  deleted_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
-- What happened to a routine on one of its days: done, skipped or moved.
CREATE TABLE routine_days (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  routine_id TEXT NOT NULL,
  day TEXT NOT NULL,
  done_at TEXT,
  skipped INTEGER NOT NULL,
  moved_to TEXT,
  start_time TEXT,
  end_time TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
-- One row per user, whose id is the user's.
CREATE TABLE settings (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  notices INTEGER NOT NULL,
  today INTEGER NOT NULL,
  today_at TEXT NOT NULL,
  tomorrow INTEGER NOT NULL,
  tomorrow_at TEXT NOT NULL,
  windows INTEGER NOT NULL,
  android INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
