-- FILE #980 · DATABASE: review pages of submitted work, status changes, withdrawals, deleted history entries of job orders · see docs/FILE-MAP.md
-- Read and written only through functions/v1/trace and jobs (api/lib/WorkReview.php, api/lib/JobRecord.php). Never served by the data API.
-- Every submitted version (submission_versions) has one review page: its number is the Review Page ID, its review_key the address.

-- What the job order asked for, line by line, beside what was done. Made when the work is submitted; the instructions are
-- copied, so that the comparison stays true when the job order is changed later.
CREATE TABLE IF NOT EXISTS review_items (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  version_id BIGINT UNSIGNED NOT NULL,
  kind       VARCHAR(10)  NOT NULL,                          -- asked (an instruction) | change (something that was changed)
  ref        VARCHAR(24)  NULL,                              -- asked: t<line of the job order>, d<line of the details>, part (their own part)
  answers    VARCHAR(24)  NULL,                              -- change: the ref of the instruction it belongs to
  matched    TINYINT(1)   NOT NULL DEFAULT 0,                -- change: 1 when the website found that instruction by its words
  sort       INT          NOT NULL DEFAULT 0,
  body       TEXT         NOT NULL,
  said       VARCHAR(12)  NULL,                              -- what the person who did the work reported: done, partial, not_done, extra, different
  said_text  TEXT         NULL,
  verdict    VARCHAR(12)  NULL,                              -- what the reviewer decided; empty: not checked yet
  comment    TEXT         NULL,
  by_id      CHAR(36)     NULL,
  by_name    VARCHAR(200) NULL,
  checked_at DATETIME(6)  NULL,
  KEY review_items_version_idx (version_id, kind, sort),
  CONSTRAINT review_items_kind_chk CHECK (kind IN ('asked', 'change')),
  CONSTRAINT review_items_said_chk CHECK (said IS NULL OR said IN ('done', 'partial', 'not_done', 'extra', 'different')),
  CONSTRAINT review_items_verdict_chk CHECK (verdict IS NULL OR verdict IN ('done', 'partial', 'not_done', 'extra', 'different')),
  CONSTRAINT review_items_version_fk FOREIGN KEY (version_id) REFERENCES submission_versions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS review_comments (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  version_id BIGINT UNSIGNED NOT NULL,
  user_id    CHAR(36)     NULL,
  user_name  VARCHAR(200) NOT NULL,
  body       TEXT         NOT NULL,
  created_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY review_comments_version_idx (version_id, id),
  CONSTRAINT review_comments_version_fk FOREIGN KEY (version_id) REFERENCES submission_versions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pictures of the page before the work and as it was submitted. Made once, never replaced. Files: private "jobs" storage.
CREATE TABLE IF NOT EXISTS submission_shots (
  version_id BIGINT UNSIGNED NOT NULL,
  side       VARCHAR(6)   NOT NULL,                          -- before | after
  screen     VARCHAR(6)   NOT NULL,                          -- desk | tablet | phone
  path       VARCHAR(300) NOT NULL,
  width      INT UNSIGNED NOT NULL,
  height     INT UNSIGNED NOT NULL,
  made_by    CHAR(36)     NULL,
  created_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (version_id, side, screen),
  CONSTRAINT submission_shots_side_chk CHECK (side IN ('before', 'after')),
  CONSTRAINT submission_shots_screen_chk CHECK (screen IN ('desk', 'tablet', 'phone')),
  CONSTRAINT submission_shots_version_fk FOREIGN KEY (version_id) REFERENCES submission_versions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every change of status in a job order: who, from what, to what, when. Lines are only ever added.
CREATE TABLE IF NOT EXISTS job_status_log (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,   -- shown as CRDC-HIS-00001
  job_id      CHAR(36)     NOT NULL,
  user_id     CHAR(36)     NULL,                             -- whose part; empty: the whole job order
  user_name   VARCHAR(200) NULL,
  old_status  VARCHAR(24)  NULL,
  new_status  VARCHAR(24)  NOT NULL,
  note        TEXT         NULL,
  revision_id CHAR(36)     NULL,
  by_id       CHAR(36)     NULL,
  by_name     VARCHAR(200) NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY job_status_log_job_idx (job_id, user_id, id),
  CONSTRAINT job_status_log_job_fk FOREIGN KEY (job_id) REFERENCES job_orders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A person, or a group, asks to be taken off a job order. The job order stays as it is until the request is decided.
CREATE TABLE IF NOT EXISTS job_withdrawals (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,  -- shown as CRDC-WDR-0001
  job_id       CHAR(36)     NOT NULL,
  user_id      CHAR(36)     NULL,
  user_name    VARCHAR(200) NOT NULL,
  group_id     CHAR(36)     NULL,                            -- asked for the whole group
  people       JSON         NOT NULL,                        -- the ids of everybody it is for
  reason       TEXT         NOT NULL,
  state        VARCHAR(10)  NOT NULL DEFAULT 'requested',
  asked_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  decided_by   CHAR(36)     NULL,
  decider_name VARCHAR(200) NULL,
  decided_at   DATETIME(6)  NULL,
  comment      TEXT         NULL,
  KEY job_withdrawals_job_idx (job_id, state),
  CONSTRAINT job_withdrawals_state_chk CHECK (state IN ('requested', 'approved', 'rejected')),
  CONSTRAINT job_withdrawals_job_fk FOREIGN KEY (job_id) REFERENCES job_orders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Entries of a history the administrator deleted. The record behind an entry is never destroyed: it only leaves the normal views.
CREATE TABLE IF NOT EXISTS history_deleted (
  entry      VARCHAR(100) NOT NULL PRIMARY KEY,              -- which entry: g:<job>:<person>, n:<note>, h:<submission>:<step>, a:<log line>, r:<draft>, d:<approved draft>
  job_id     CHAR(36)     NULL,
  label      VARCHAR(300) NOT NULL,
  reason     VARCHAR(500) NULL,
  by_id      CHAR(36)     NULL,
  by_name    VARCHAR(200) NULL,
  deleted_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY history_deleted_job_idx (job_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
