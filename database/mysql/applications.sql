-- FILE #982 · DATABASE: collaboration applications: their documents and their history · see docs/FILE-MAP.md
-- Read and written only through functions/v1/collab-requests (api/lib/Applications.php). Never served by the data API.
-- The application itself is a row of collaboration_requests (accounts.sql); api/setup.php adds its newer columns.

CREATE TABLE IF NOT EXISTS collab_files (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  no           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,   -- shown as CRDC-DOC-00001 (CRDC-PFL-00001 for a portfolio)
  request_id   CHAR(36)     NOT NULL,
  slot         VARCHAR(12)  NOT NULL,                            -- photo | student_id | completion | portfolio | work | extra | room (added in the interview)
  path         VARCHAR(500) NOT NULL,                            -- in the private uploads storage: <applicant>/collab/…
  name         VARCHAR(200) NOT NULL,
  mime         VARCHAR(60)  NOT NULL,
  size_bytes   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  sha256       CHAR(64)     NOT NULL,                            -- to notice the same student ID in two applications
  verdict      VARCHAR(10)  NULL,                                -- verified | refused; empty: nobody checked it yet
  verdict_note VARCHAR(500) NULL,
  checked_by   CHAR(36)     NULL,
  checked_name VARCHAR(200) NULL,
  checked_at   DATETIME(6)  NULL,
  added_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  replaced_at  DATETIME(6)  NULL,                                -- taken out by the applicant in an update; kept for the history
  KEY collab_files_request_idx (request_id, slot),
  KEY collab_files_hash_idx (sha256),
  CONSTRAINT collab_files_slot_chk CHECK (slot IN ('photo', 'student_id', 'completion', 'portfolio', 'work', 'extra', 'room')),
  CONSTRAINT collab_files_verdict_chk CHECK (verdict IS NULL OR verdict IN ('verified', 'refused')),
  CONSTRAINT collab_files_request_fk FOREIGN KEY (request_id) REFERENCES collaboration_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collab_history (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id CHAR(36)     NOT NULL,
  at         DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actor_id   CHAR(36)     NULL,
  actor_name VARCHAR(200) NOT NULL,
  actor_role VARCHAR(20)  NOT NULL,                              -- applicant | administrator | staff | website
  event      VARCHAR(120) NOT NULL,
  from_stage VARCHAR(24)  NULL,
  to_stage   VARCHAR(24)  NULL,
  ref        VARCHAR(40)  NULL,                                  -- the document or interview it is about
  note       TEXT         NULL,
  shown      TINYINT(1)   NOT NULL DEFAULT 0,                    -- 1: the applicant sees this line too
  KEY collab_history_request_idx (request_id, id),
  CONSTRAINT collab_history_request_fk FOREIGN KEY (request_id) REFERENCES collaboration_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
