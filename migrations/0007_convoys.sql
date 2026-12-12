CREATE TABLE convoys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, game TEXT NOT NULL, server TEXT NOT NULL,
  origin TEXT NOT NULL, destination TEXT NOT NULL, notes TEXT NOT NULL,
  meeting INTEGER NOT NULL, departure INTEGER NOT NULL CHECK(departure>meeting),
  cancelled INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX convoy_calendar ON convoys(departure);
CREATE TABLE convoy_signups (
  convoy INTEGER NOT NULL REFERENCES convoys(id), uid INTEGER NOT NULL REFERENCES users(id),
  joined INTEGER NOT NULL, attendance TEXT NOT NULL DEFAULT 'registered'
    CHECK(attendance IN ('registered','present','absent')),
  PRIMARY KEY(convoy,uid)
);
CREATE INDEX convoy_driver ON convoy_signups(uid);
CREATE TRIGGER clear_convoy_signups AFTER UPDATE OF status ON users
WHEN NEW.status IN ('removed','erased') BEGIN
  DELETE FROM convoy_signups WHERE uid=NEW.id;
END;
