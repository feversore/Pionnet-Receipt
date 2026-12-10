CREATE TABLE IF NOT EXISTS web_receipt_state (
  owner TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
  revision INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (owner, kind, id)
);
CREATE TABLE IF NOT EXISTS claim_lock (month TEXT PRIMARY KEY, job TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS employee_registration (
  employee TEXT PRIMARY KEY NOT NULL CHECK (length(employee) BETWEEN 1 AND 40 AND employee NOT GLOB '*[^a-zA-Z0-9_-]*'),
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0,1))
);
CREATE UNIQUE INDEX IF NOT EXISTS employee_single_admin ON employee_registration(is_admin) WHERE is_admin=1;
