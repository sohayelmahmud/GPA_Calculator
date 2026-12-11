PRAGMA foreign_keys = OFF;

CREATE TABLE users_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  roll TEXT UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT,
  salt TEXT,
  created_at INTEGER NOT NULL,
  program TEXT,
  semester INTEGER,
  section TEXT,
  google_sub TEXT
);

INSERT INTO users_new (
  id, name, roll, email, password_hash, salt, created_at,
  program, semester, section, google_sub
)
SELECT
  id, name, roll, email, password_hash, salt, created_at,
  program, semester, section, NULL
FROM users;

DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

PRAGMA foreign_keys = ON;

CREATE UNIQUE INDEX idx_users_google_sub
  ON users(google_sub)
  WHERE google_sub IS NOT NULL;
