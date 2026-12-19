-- Study plan tags imported from Tasks (Jim, 20 Dec 2026).
ALTER TABLE study_plans ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
