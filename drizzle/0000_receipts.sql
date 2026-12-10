CREATE TABLE IF NOT EXISTS web_receipt_state (
  owner TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
  revision INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (owner, kind, id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS claim_lock (month TEXT PRIMARY KEY, job TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS device_request (
  employee TEXT NOT NULL, device TEXT NOT NULL, code TEXT NOT NULL UNIQUE,
  approved INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (employee, device)
);
