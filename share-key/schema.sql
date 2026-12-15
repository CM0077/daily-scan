CREATE TABLE IF NOT EXISTS auth_limits (bucket TEXT PRIMARY KEY, slot INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS auth_limits_slot ON auth_limits(slot);
