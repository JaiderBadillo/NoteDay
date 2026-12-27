CREATE TABLE payments (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  varies INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  category_id TEXT,
  repeat TEXT NOT NULL,
  starts_on TEXT NOT NULL,
  notice INTEGER NOT NULL,
  deleted_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
-- The dates that were skipped. The recorded ones are movements with this same id.
CREATE TABLE payment_days (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  day TEXT NOT NULL,
  skipped INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
