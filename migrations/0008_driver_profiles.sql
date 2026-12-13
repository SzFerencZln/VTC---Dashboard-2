CREATE TABLE driver_profiles (
  uid INTEGER PRIMARY KEY REFERENCES users(id),
  bio TEXT NOT NULL DEFAULT '',
  truckersmp TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  since INTEGER NOT NULL,
  exact_date INTEGER NOT NULL DEFAULT 1
);
-- The retention migration backfilled decision_at, so it cannot establish a join date.
INSERT INTO driver_profiles(uid,since,exact_date)
SELECT id,unixepoch()*1000,0 FROM users WHERE status='approved';
CREATE TRIGGER new_driver_profile AFTER INSERT ON users
WHEN NEW.status='approved' BEGIN
  INSERT INTO driver_profiles(uid,since) VALUES(NEW.id,unixepoch()*1000);
END;
CREATE TRIGGER approve_driver_profile AFTER UPDATE OF status ON users
WHEN NEW.status='approved' AND OLD.status!='approved' BEGIN
  INSERT INTO driver_profiles(uid,since) VALUES(NEW.id,unixepoch()*1000);
END;
CREATE TRIGGER remove_driver_profile AFTER UPDATE OF status ON users
WHEN NEW.status IN ('removed','erased') BEGIN
  DELETE FROM driver_profiles WHERE uid=NEW.id;
END;
