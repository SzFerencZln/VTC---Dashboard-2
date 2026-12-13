CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid INTEGER NOT NULL REFERENCES users(id),
  destination TEXT NOT NULL,
  message TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch()*1000),
  seen INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX inbox ON notifications(uid,id);
CREATE INDEX unread_notifications ON notifications(uid,seen);
CREATE INDEX notification_age ON notifications(created);

CREATE VIEW reviewers AS
SELECT id,role FROM users WHERE status='approved' AND
  (role='admin' OR EXISTS(SELECT 1 FROM applications WHERE uid=users.id AND team='HR' AND status='accepted'));

CREATE TRIGGER notify_registration AFTER INSERT ON users WHEN NEW.status='pending' BEGIN
  INSERT INTO notifications(uid,destination,message)
  SELECT id,CASE role WHEN 'admin' THEN 'Admin review' ELSE 'Driver applications' END,
    'A driver application is ready for review.' FROM reviewers;
END;

CREATE TRIGGER notify_member AFTER UPDATE OF status ON users BEGIN
  DELETE FROM notifications WHERE uid=NEW.id AND NEW.status IN ('removed','erased');
  INSERT INTO notifications(uid,destination,message)
  SELECT NEW.id,'Overview','Welcome to NorrFood Express! Your account was approved.'
  WHERE NEW.status='approved' AND OLD.status='pending';
END;

CREATE TRIGGER notify_rank AFTER UPDATE OF assigned_rank ON users
WHEN NEW.assigned_rank IS NOT OLD.assigned_rank AND NEW.status='approved' BEGIN
  INSERT INTO notifications(uid,destination,message)
  VALUES(NEW.id,'Overview',coalesce('Your rank is now '||NEW.assigned_rank||'.','Your rank is now based on points.'));
END;

CREATE TRIGGER notify_job_review AFTER INSERT ON jobs WHEN NEW.status='pending' BEGIN
  INSERT INTO notifications(uid,destination,message)
  SELECT id,'Admin review','A manual job is ready for review.' FROM users WHERE role='admin' AND status='approved';
END;

CREATE TRIGGER notify_job_result AFTER UPDATE OF status ON jobs
WHEN OLD.status!=NEW.status AND NEW.status IN ('approved','rejected','deleted') AND NEW.source!='distance' BEGIN
  INSERT INTO notifications(uid,destination,message)
  SELECT id,'Overview','Job #'||NEW.id||' ('||round(NEW.meters/1000.0,2)||' km) was '||NEW.status||'.'
  FROM users WHERE id=NEW.uid AND status='approved';
END;

CREATE TRIGGER notify_team_new AFTER INSERT ON applications
BEGIN
  INSERT INTO notifications(uid,destination,message)
  SELECT NEW.uid,'Recruitment',NEW.team||CASE NEW.status
    WHEN 'reviewing' THEN ' application is under review.'
    WHEN 'accepted' THEN ' role granted.'
    WHEN 'declined' THEN ' application declined.'
    WHEN 'revoked' THEN ' role removed.' END
  WHERE NEW.status IN ('reviewing','accepted','declined','revoked');
  INSERT INTO notifications(uid,destination,message)
  SELECT id,'Recruitment','A new '||NEW.team||' application is ready for review.' FROM reviewers
  WHERE NEW.status='pending' AND id!=NEW.uid AND (role='admin' OR (NEW.hr_visible=1 AND NEW.team IN ('CC','ET')));
END;

CREATE TRIGGER notify_team_change AFTER UPDATE OF status ON applications
WHEN NEW.status!=OLD.status BEGIN
  INSERT INTO notifications(uid,destination,message)
  SELECT NEW.uid,'Recruitment',NEW.team||CASE NEW.status
    WHEN 'reviewing' THEN ' application is under review.'
    WHEN 'accepted' THEN ' role granted.'
    WHEN 'declined' THEN ' application declined.'
    WHEN 'revoked' THEN ' role removed.' END
  WHERE NEW.status IN ('reviewing','accepted','declined','revoked');
  INSERT INTO notifications(uid,destination,message)
  SELECT id,'Recruitment','A new '||NEW.team||' application is ready for review.' FROM reviewers
  WHERE NEW.status='pending' AND id!=NEW.uid AND (role='admin' OR (NEW.hr_visible=1 AND NEW.team IN ('CC','ET')));
END;

CREATE TRIGGER notify_message AFTER INSERT ON recruitment_messages BEGIN
  INSERT INTO notifications(uid,destination,message)
  SELECT NEW.applicant,'Recruitment',NEW.team||CASE WHEN NEW.sender=0 THEN ' recruitment is waiting for your reply.'
    ELSE ' recruitment sent you a message.' END WHERE NEW.sender!=NEW.applicant;
  INSERT INTO notifications(uid,destination,message)
  SELECT id,'Recruitment','An applicant replied in '||NEW.team||' recruitment.' FROM reviewers
  WHERE NEW.sender=NEW.applicant AND id!=NEW.applicant AND (role='admin' OR
    (NEW.team IN ('CC','ET') AND EXISTS(SELECT 1 FROM applications WHERE team=NEW.team AND uid=NEW.applicant AND hr_visible=1)));
END;

CREATE TRIGGER notify_convoy AFTER INSERT ON convoys BEGIN
  INSERT INTO notifications(uid,destination,message)
  SELECT id,'Convoys','New convoy: '||NEW.title FROM users WHERE status='approved';
END;
CREATE TRIGGER notify_convoy_change AFTER UPDATE OF revision ON convoys WHEN NEW.revision!=OLD.revision BEGIN
  INSERT INTO notifications(uid,destination,message)
  SELECT uid,'Convoys',CASE WHEN NEW.cancelled=1 THEN 'Convoy cancelled: ' ELSE 'Convoy updated: ' END||NEW.title
  FROM convoy_signups WHERE convoy=NEW.id;
END;
