-- Existing conversations were shared only with applicants and admins.
ALTER TABLE applications ADD COLUMN hr_visible INTEGER NOT NULL DEFAULT 0;
