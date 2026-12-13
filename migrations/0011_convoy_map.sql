ALTER TABLE convoys ADD COLUMN waypoints TEXT NOT NULL DEFAULT '[]';
ALTER TABLE driver_profiles ADD COLUMN map_convoy INTEGER;
CREATE INDEX convoy_live_window ON convoys(departure,cancelled);

CREATE TRIGGER stop_map_group AFTER UPDATE OF map_key ON driver_profiles
WHEN NEW.map_key IS NULL BEGIN
  UPDATE driver_profiles SET map_convoy=NULL WHERE uid=NEW.uid;
END;
CREATE TRIGGER leave_map_group AFTER DELETE ON convoy_signups BEGIN
  UPDATE driver_profiles SET map_convoy=NULL WHERE uid=OLD.uid AND map_convoy=OLD.convoy;
END;
CREATE TRIGGER absent_map_group AFTER UPDATE OF attendance ON convoy_signups
WHEN NEW.attendance='absent' BEGIN
  UPDATE driver_profiles SET map_convoy=NULL WHERE uid=NEW.uid AND map_convoy=NEW.convoy;
END;
CREATE TRIGGER reset_map_group AFTER UPDATE OF cancelled,game,meeting,departure ON convoys
WHEN NEW.cancelled=1 OR NEW.game<>OLD.game OR NEW.meeting<>OLD.meeting OR NEW.departure<>OLD.departure BEGIN
  UPDATE driver_profiles SET map_convoy=NULL WHERE map_convoy=NEW.id;
END;
