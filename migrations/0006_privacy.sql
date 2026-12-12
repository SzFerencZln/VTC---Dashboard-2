CREATE TABLE privacy_requests(
  id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL,
  kind TEXT NOT NULL, details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
  response TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX privacy_owner ON privacy_requests(uid,created);
CREATE INDEX privacy_queue ON privacy_requests(status,updated);
CREATE TABLE staff_activity(
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor INTEGER, action TEXT NOT NULL,
  subject INTEGER, recorded INTEGER NOT NULL
);
CREATE INDEX activity_age ON staff_activity(recorded);

-- Start a full grace period on migration, including for undated legacy records.
ALTER TABLE users ADD COLUMN decision_at INTEGER;
ALTER TABLE applications ADD COLUMN closed_at INTEGER;
UPDATE users SET decision_at=unixepoch()*1000 WHERE status IN ('approved','removed','rejected');
UPDATE applications SET closed_at=unixepoch()*1000 WHERE status IN ('accepted','declined','revoked');
CREATE TRIGGER date_driver_decision AFTER UPDATE OF status ON users
WHEN NEW.status!=OLD.status BEGIN
  UPDATE users SET decision_at=CASE WHEN NEW.status IN ('approved','removed','rejected')
    THEN unixepoch()*1000 END WHERE id=NEW.id;
END;
CREATE TRIGGER date_team_decision AFTER UPDATE OF status ON applications
WHEN OLD.status!=NEW.status BEGIN
  UPDATE applications SET closed_at=CASE WHEN NEW.status IN ('accepted','declined','revoked')
    THEN unixepoch()*1000 END WHERE team=NEW.team AND uid=NEW.uid;
END;
CREATE TRIGGER extend_team_conversation AFTER INSERT ON recruitment_messages
WHEN NEW.sender!=0 BEGIN
  UPDATE applications SET closed_at=unixepoch()*1000
    WHERE team=NEW.team AND uid=NEW.applicant AND status IN ('accepted','declined');
END;
CREATE TRIGGER clear_team_conversation AFTER UPDATE OF closed_at ON applications
WHEN OLD.closed_at IS NOT NULL AND NEW.closed_at IS NULL AND NEW.status IN ('accepted','declined','revoked') BEGIN
  DELETE FROM recruitment_messages WHERE team=NEW.team AND applicant=NEW.uid;
END;
CREATE INDEX account_retention ON users(status,decision_at);
CREATE INDEX team_retention ON applications(closed_at);
CREATE INDEX job_owner ON jobs(uid);
CREATE INDEX message_applicant ON recruitment_messages(applicant);
CREATE INDEX message_author ON recruitment_messages(sender);

-- Reserve the numeric ID so a stale session or review cannot target a future driver.
-- Clear the account and all dependent records in the same statement.
CREATE TRIGGER erase_personal_data AFTER UPDATE OF status ON users
WHEN NEW.status='erased' AND OLD.status!='erased' BEGIN
  DELETE FROM sessions WHERE uid=NEW.id;
  DELETE FROM auth_codes WHERE uid=NEW.id;
  DELETE FROM registration_mail WHERE uid=NEW.id;
  DELETE FROM applications WHERE uid=NEW.id;
  DELETE FROM recruitment_messages WHERE applicant=NEW.id OR sender=NEW.id;
  DELETE FROM jobs WHERE uid=NEW.id;
  DELETE FROM privacy_requests WHERE uid=NEW.id;
  UPDATE staff_activity SET actor=NULL WHERE actor=NEW.id;
  UPDATE staff_activity SET subject=NULL WHERE subject=NEW.id;
  UPDATE users SET name='erased-' || lower(hex(randomblob(16))),email=NULL,
    password='',role='driver',token=NULL,assigned_rank=NULL,driver_application=NULL,
    terms_version=NULL,terms_accepted_at=NULL,email_verified_at=NULL,factor=NULL,
    factor_step=NULL,recovery_hash=NULL WHERE id=NEW.id;
END;
