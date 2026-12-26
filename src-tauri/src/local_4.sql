-- Money is whole Colombian pesos, never decimals. The checks keep a float out of the file.
CREATE TABLE accounts (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  opening INTEGER NOT NULL CHECK (typeof(opening) = 'integer'),
  archived_at TEXT,
  deleted_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE money_categories (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  color INTEGER NOT NULL,
  monthly_limit INTEGER CHECK (monthly_limit IS NULL OR typeof(monthly_limit) = 'integer'),
  deleted_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
-- A transfer is one row with both accounts, so it can never arrive by halves.
CREATE TABLE movements (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  detail TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (typeof(amount) = 'integer'),
  account_id TEXT NOT NULL,
  to_account_id TEXT,
  category_id TEXT,
  deleted_at TEXT,
  rev INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  dirty INTEGER NOT NULL,
  base TEXT,
  PRIMARY KEY (user_id, id)
);
