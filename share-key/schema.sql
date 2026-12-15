CREATE TABLE IF NOT EXISTS auth_limits (bucket TEXT PRIMARY KEY, slot INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS auth_limits_slot ON auth_limits(slot);

CREATE TABLE IF NOT EXISTS access_users (
  username TEXT PRIMARY KEY,
  disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1)),
  pin_digest TEXT,
  pin_expires INTEGER NOT NULL DEFAULT 0,
  pin_tries INTEGER NOT NULL DEFAULT 0,
  password_tag TEXT,
  password_salt TEXT,
  session_version TEXT
);
