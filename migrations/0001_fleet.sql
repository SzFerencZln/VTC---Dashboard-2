CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,password TEXT NOT NULL,role TEXT NOT NULL,status TEXT NOT NULL,token TEXT UNIQUE, email TEXT COLLATE NOCASE, assigned_rank TEXT);

CREATE TABLE sessions(hash TEXT PRIMARY KEY,uid INTEGER NOT NULL,expires INTEGER NOT NULL);

CREATE TABLE jobs(id INTEGER PRIMARY KEY,uid INTEGER NOT NULL,origin TEXT,destination TEXT,cargo TEXT,meters INTEGER,evidence TEXT,source TEXT,status TEXT,event TEXT, logged_at INTEGER,UNIQUE(uid,event));

CREATE TABLE recruitment(team TEXT PRIMARY KEY, enabled INTEGER, closes INTEGER);

CREATE TABLE applications(team TEXT, uid INTEGER, motivation TEXT, experience TEXT, availability TEXT, status TEXT DEFAULT 'pending', reason TEXT, allow_replies INTEGER NOT NULL DEFAULT 0, waiting INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(team,uid));

CREATE TABLE registration_mail(uid INTEGER PRIMARY KEY);

CREATE TABLE recruitment_messages(
  id INTEGER PRIMARY KEY, team TEXT NOT NULL, applicant INTEGER NOT NULL,
  sender INTEGER NOT NULL, message TEXT NOT NULL, sent INTEGER NOT NULL);

CREATE UNIQUE INDEX users_email ON users(email);

CREATE INDEX conversation ON recruitment_messages(team,applicant,id);

CREATE TRIGGER timestamp_new_job AFTER INSERT ON jobs
  WHEN NEW.logged_at IS NULL BEGIN
    UPDATE jobs SET logged_at=unixepoch() WHERE id=NEW.id;
  END;

CREATE TRIGGER revoke_member AFTER UPDATE OF status ON users
WHEN NEW.status='removed' BEGIN
  DELETE FROM sessions WHERE uid=NEW.id;
  DELETE FROM applications WHERE uid=NEW.id;
  UPDATE jobs SET status='deleted' WHERE uid=NEW.id AND status='pending';
END;

CREATE TRIGGER queue_confirmation AFTER INSERT ON users
  WHEN NEW.email IS NOT NULL AND NEW.status='pending' BEGIN
    INSERT INTO registration_mail VALUES(NEW.id);
  END;

CREATE TRIGGER log_reply_request AFTER UPDATE OF waiting ON applications
WHEN NEW.waiting=1 AND OLD.waiting=0 BEGIN
  INSERT INTO recruitment_messages(team,applicant,sender,message,sent)
    VALUES(NEW.team,NEW.uid,0,'Waiting for user response',unixepoch()*1000);
END;

CREATE TRIGGER acknowledge_reply AFTER INSERT ON recruitment_messages
WHEN NEW.sender=NEW.applicant BEGIN
  UPDATE applications SET waiting=0 WHERE team=NEW.team AND uid=NEW.applicant AND waiting=1;
END;

CREATE TRIGGER finish_wait AFTER UPDATE OF status ON applications
WHEN NEW.status!='reviewing' AND NEW.waiting=1 BEGIN
  UPDATE applications SET waiting=0 WHERE team=NEW.team AND uid=NEW.uid;
END;
