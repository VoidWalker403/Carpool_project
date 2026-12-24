-- Additive. A deployment never grants anyone operator access or resets a pause.
CREATE TABLE IF NOT EXISTS safety_staff (
  actor TEXT PRIMARY KEY NOT NULL CHECK(length(actor)=64)
);
CREATE TABLE IF NOT EXISTS safety_policy (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  halted INTEGER NOT NULL CHECK(halted IN (0,1)),
  strict_mode INTEGER NOT NULL DEFAULT 0 CHECK(strict_mode IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,
  changed_by TEXT,
  changed_at INTEGER
);
INSERT OR IGNORE INTO safety_policy(singleton,halted) VALUES(1,0);
CREATE TABLE IF NOT EXISTS safety_cases (
  id TEXT PRIMARY KEY NOT NULL,
  ride TEXT NOT NULL,
  reporter TEXT NOT NULL,
  subject TEXT NOT NULL,
  category TEXT NOT NULL,
  detail TEXT NOT NULL,
  created INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'Received' CHECK(status IN ('Received','Reviewing','Closed')),
  reviewed_by TEXT,
  reviewed_at INTEGER,
  closed_by TEXT,
  closed_at INTEGER,
  lifted_at INTEGER,
  lifted_by TEXT,
  outcome TEXT,
  UNIQUE (reporter,ride,subject)
);
CREATE INDEX IF NOT EXISTS safety_case_queue ON safety_cases(status,created);
CREATE INDEX IF NOT EXISTS safety_case_retention ON safety_cases(closed_at);
CREATE INDEX IF NOT EXISTS safety_case_history ON safety_cases(reporter,created);
CREATE INDEX IF NOT EXISTS safety_case_restrictions ON safety_cases(subject,outcome,closed_at);
