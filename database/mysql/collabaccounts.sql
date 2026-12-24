-- FILE #984 · DATABASE: accounts of student collaborators and artist collaborators, their IDs and onboarding · see docs/FILE-MAP.md
-- Read and written only through functions/v1/collab-accounts (api/lib/Collab.php). Never served by the data API.
-- The person keeps the same sign-in account (users, profiles); this row makes them a collaborator.

CREATE TABLE IF NOT EXISTS collab_accounts (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  user_id       CHAR(36)     NOT NULL,
  request_id    CHAR(36)     NULL,                               -- the application; empty: added by the administrator directly
  kind          VARCHAR(10)  NOT NULL,                           -- student | artist
  code          VARCHAR(30)  NOT NULL UNIQUE,                    -- CRDC-SCL-0001 | CRDC-ACL-0001: also works for signing in
  name          VARCHAR(200) NOT NULL,                           -- as confirmed by the administrator
  status        VARCHAR(10)  NOT NULL DEFAULT 'active',          -- active | suspended | closed
  status_note   VARCHAR(500) NULL,
  created_by    CHAR(36)     NULL,
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  setup_hash    CHAR(64)     NULL UNIQUE,                        -- the password link: SHA-256 only, used once
  setup_until   DATETIME(6)  NULL,
  setup_used_at DATETIME(6)  NULL,
  welcome_ok    TINYINT(1)   NULL,                               -- was the onboarding email accepted by the mail server?
  welcome_at    DATETIME(6)  NULL,
  first_in_at   DATETIME(6)  NULL,                               -- first sign-in as a collaborator
  onboarded_at  DATETIME(6)  NULL,                               -- opened the dashboard and accepted the guidelines
  UNIQUE KEY collab_accounts_one (user_id, kind),
  KEY collab_accounts_kind_idx (kind, status),
  CONSTRAINT collab_accounts_kind_chk CHECK (kind IN ('student', 'artist')),
  CONSTRAINT collab_accounts_status_chk CHECK (status IN ('active', 'suspended', 'closed')),
  CONSTRAINT collab_accounts_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT collab_accounts_request_fk FOREIGN KEY (request_id) REFERENCES collaboration_requests(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
