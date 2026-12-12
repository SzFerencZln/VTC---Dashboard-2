ALTER TABLE users ADD COLUMN email_verified_at INTEGER;
ALTER TABLE users ADD COLUMN factor TEXT;
ALTER TABLE users ADD COLUMN factor_step INTEGER;
ALTER TABLE users ADD COLUMN recovery_hash TEXT;
-- Keep the original three-column session layout compatible during rollout.
CREATE TABLE session_devices(hash TEXT PRIMARY KEY, sid TEXT UNIQUE NOT NULL, device TEXT);
INSERT INTO session_devices(hash,sid) SELECT hash,lower(hex(randomblob(16))) FROM sessions;
CREATE TRIGGER session_label AFTER INSERT ON sessions BEGIN
  INSERT INTO session_devices(hash,sid) VALUES(NEW.hash,lower(hex(randomblob(16))));
END;
CREATE TRIGGER forget_session AFTER DELETE ON sessions BEGIN
  DELETE FROM session_devices WHERE hash=OLD.hash;
END;
CREATE INDEX session_owner ON sessions(uid,expires);
CREATE TABLE auth_limits(bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX limit_expiry ON auth_limits(expires);
CREATE TABLE auth_codes(uid INTEGER, purpose TEXT, digest TEXT, expires INTEGER, PRIMARY KEY(uid,purpose));
CREATE INDEX code_expiry ON auth_codes(expires);
CREATE TRIGGER invalidate_credentials AFTER UPDATE OF password,factor,status ON users
WHEN OLD.password IS NOT NEW.password OR OLD.factor IS NOT NEW.factor OR NEW.status='removed'
BEGIN
  DELETE FROM sessions WHERE uid=NEW.id;
  DELETE FROM auth_codes WHERE uid=NEW.id;
END;
