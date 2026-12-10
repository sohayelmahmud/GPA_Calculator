ALTER TABLE users ADD COLUMN program TEXT;
ALTER TABLE users ADD COLUMN semester INTEGER;
ALTER TABLE users ADD COLUMN section TEXT;

UPDATE users
SET program = UPPER(SUBSTR(roll, 6, 3))
WHERE program IS NULL
  AND UPPER(SUBSTR(roll, 6, 3)) IN ('BCS', 'BSE', 'BAI', 'BDS');
