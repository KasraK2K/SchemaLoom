-- The Pulse theme's wire style (electric | pulse | rope), saved with the appearance.
-- Plain text, validated by @schemaloom/contracts' appearance schema.
ALTER TABLE users ADD COLUMN ui_wire TEXT NOT NULL DEFAULT 'electric';
