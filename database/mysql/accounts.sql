-- FILE #968 · Collaboration requests from registered customers · see docs/FILE-MAP.md
-- Run by api/setup.php (safe to run again). Adds 1 table: collaboration_requests.

-- A registered customer asks to become an Artist Collaborator or a Student Collaborator.
-- CRDC reviews it (approve, reject or ask for more information). An approved artist keeps
-- the same account: its role changes to a collaborator; nothing is copied to a new account.
CREATE TABLE IF NOT EXISTS collaboration_requests (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  code         VARCHAR(20)  NOT NULL,                        -- CRDC-C-26-…
  user_id      CHAR(36)     NOT NULL,
  kind         VARCHAR(10)  NOT NULL,                        -- artist | student
  status       VARCHAR(12)  NOT NULL DEFAULT 'submitted',    -- submitted | more_info | approved | rejected | withdrawn
  statement    TEXT         NOT NULL,                        -- what they want to do with CRDC
  discipline   VARCHAR(160) NULL,
  experience   TEXT         NULL,
  links        JSON         NOT NULL,                        -- [{label, url}] portfolio, website, social
  files        JSON         NOT NULL,                        -- [{path, name}] in the private uploads bucket
  reviewer_note TEXT        NULL,                            -- shown to the applicant (more information, reason)
  decided_by   CHAR(36)     NULL,
  decided_at   DATETIME(6)  NULL,
  created_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY collaboration_requests_code_uq (code),
  KEY collaboration_requests_user_idx (user_id, created_at),
  KEY collaboration_requests_status_idx (status, created_at),
  CONSTRAINT collaboration_requests_kind_chk CHECK (kind IN ('artist', 'student')),
  CONSTRAINT collaboration_requests_status_chk CHECK (status IN ('submitted', 'more_info', 'approved', 'rejected', 'withdrawn')),
  CONSTRAINT collaboration_requests_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT collaboration_requests_decided_fk FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
