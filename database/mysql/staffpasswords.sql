-- FILE #976 · DATABASE: staff passwords the administrator gave, and password changes waiting for approval · see docs/FILE-MAP.md
-- One row per staff member, teacher or artist collaborator (api/lib/StaffPasswords.php). Never served by the data API.
CREATE TABLE IF NOT EXISTS staff_passwords (
  user_id      CHAR(36)     NOT NULL PRIMARY KEY,
  given_enc    TEXT         NULL,                           -- the password the administrator gave, encrypted; emptied once the person has their own
  given_at     DATETIME(6)  NULL,
  given_by     CHAR(36)     NULL,
  pending_hash VARCHAR(255) NULL,                           -- bcrypt hash of the new password the person chose; it works only after approval
  pending_how  VARCHAR(10)  NULL,                           -- change (signed in) | reset (link in a "forgot password" email)
  pending_id   CHAR(36)     NULL,                           -- a new id for every request, so an approval never lands on a later one
  pending_at   DATETIME(6)  NULL,
  decided      VARCHAR(10)  NULL,                           -- the last answer: approved | declined
  decided_at   DATETIME(6)  NULL,
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY staff_passwords_pending_idx (pending_at),
  CONSTRAINT staff_passwords_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
