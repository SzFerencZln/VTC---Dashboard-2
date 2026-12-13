ALTER TABLE driver_profiles ADD COLUMN map_key TEXT;
ALTER TABLE driver_profiles ADD COLUMN map_speed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE driver_profiles ADD COLUMN map_cargo INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER reset_map_pairing AFTER UPDATE OF token ON users WHEN NEW.token IS NOT OLD.token BEGIN
  UPDATE driver_profiles SET map_key=NULL,map_speed=0,map_cargo=0 WHERE uid=NEW.id;
END;
