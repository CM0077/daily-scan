-- Dedicated pilot D1 database only. No raw IP or email values are stored.
CREATE TABLE IF NOT EXISTS auth_limits (
  bucket TEXT PRIMARY KEY,
  slot INTEGER NOT NULL,
  hits INTEGER NOT NULL CHECK (hits > 0)
) STRICT;
CREATE INDEX IF NOT EXISTS auth_limits_by_slot ON auth_limits(slot);
