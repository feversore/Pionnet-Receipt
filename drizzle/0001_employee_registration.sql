CREATE TABLE employee_registration (
  employee TEXT PRIMARY KEY NOT NULL CHECK (length(employee) BETWEEN 1 AND 40 AND employee NOT GLOB '*[^a-zA-Z0-9_-]*'),
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0,1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX employee_single_admin ON employee_registration(is_admin) WHERE is_admin=1;
