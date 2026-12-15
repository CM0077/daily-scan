CREATE TABLE IF NOT EXISTS owner_signins (
 id INTEGER PRIMARY KEY, username TEXT NOT NULL, at INTEGER NOT NULL, country TEXT
);
CREATE INDEX IF NOT EXISTS owner_signins_at ON owner_signins(at);
CREATE TABLE IF NOT EXISTS owner_visits (
 day INTEGER NOT NULL, username TEXT NOT NULL, views INTEGER NOT NULL, last_at INTEGER NOT NULL,
 PRIMARY KEY(day, username)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS owner_prune_after_signin AFTER INSERT ON owner_signins BEGIN
 DELETE FROM owner_signins WHERE at < NEW.at - 2592000;
 DELETE FROM owner_visits WHERE day < CAST((NEW.at + 19800) / 86400 AS INTEGER) - 29;
END;
CREATE TRIGGER IF NOT EXISTS owner_prune_after_visit AFTER INSERT ON owner_visits BEGIN
 DELETE FROM owner_signins WHERE at < NEW.last_at - 2592000;
 DELETE FROM owner_visits WHERE day < NEW.day - 29;
END;
