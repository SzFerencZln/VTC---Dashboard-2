-- Leave earlier accounts unmarked. Never infer acceptance from account creation.
ALTER TABLE users ADD COLUMN terms_version TEXT;
ALTER TABLE users ADD COLUMN terms_accepted_at INTEGER;
