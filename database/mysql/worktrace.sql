-- FILE #979 · DATABASE: tracing work: reference IDs, submitted versions, approved drafts, what a job order asked for · see docs/FILE-MAP.md
-- Read and written only through functions/v1/trace, review, drafts and jobs (api/lib/Trace.php). Never served by the data API.
-- Names and codes are copied into the records on purpose: an approved draft must still say who made it, for which group
-- and job order, after an account, a group or a page is gone. That is also why the people here have no foreign keys.

-- One reference ID per person, given once and never used again: CRDC-EMP-0001, CRDC-COL-0002, CRDC-STU-0003...
CREATE TABLE IF NOT EXISTS person_refs (
  no         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id    CHAR(36)        NOT NULL,
  prefix     VARCHAR(4)      NOT NULL,                       -- ADM, EMP, TCH, COL, STU: what the person was when the ID was given
  created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY person_refs_user_uq (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every version somebody submitted, exactly as it was sent. Never changed afterwards, only the decision is added.
CREATE TABLE IF NOT EXISTS submission_versions (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,   -- shown as CRDC-VER-00001
  revision_id  CHAR(36)     NOT NULL,                        -- the submission (content_revisions)
  round        INT UNSIGNED NOT NULL,                        -- 1, 2, 3... for the same submission
  base         JSON         NULL,                            -- what was there when it was submitted
  data         JSON         NULL,
  places       JSON         NULL,                            -- [{id, label}] the sections or parts that differ
  comment      TEXT         NULL,                            -- the person's own description
  extra        TEXT         NULL,                            -- what they changed that nobody asked for, in their words
  job_id       CHAR(36)     NULL,
  group_id     CHAR(36)     NULL,
  request_id   CHAR(36)     NULL,                            -- the project (a commission or other request)
  person_id    CHAR(36)     NOT NULL,
  person_name  VARCHAR(200) NOT NULL,
  submitted_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  decision     VARCHAR(20)  NULL,                            -- accepted, approved, changes_requested, rejected, withdrawn
  decided_by   CHAR(36)     NULL,
  decider_name VARCHAR(200) NULL,
  decided_at   DATETIME(6)  NULL,
  feedback     TEXT         NULL,
  review_key   CHAR(24)     NULL,                            -- the address of its review page (jobreview.sql)
  UNIQUE KEY submission_versions_key_uq (review_key),
  UNIQUE KEY submission_versions_round_uq (revision_id, round),
  KEY submission_versions_job_idx (job_id),
  CONSTRAINT submission_versions_rev_fk FOREIGN KEY (revision_id) REFERENCES content_revisions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Approved work the administrator saved as a draft, in the drafts of the place where it was made.
CREATE TABLE IF NOT EXISTS approved_drafts (
  id            CHAR(36)        NOT NULL PRIMARY KEY,
  no            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,       -- shown as CRDC-DRF-0001
  revision_id   CHAR(36)     NOT NULL,                       -- no foreign key: the draft outlives the submission
  submission_no BIGINT UNSIGNED NOT NULL,
  version_id    BIGINT UNSIGNED NULL,                        -- the submitted version that was approved
  kind          VARCHAR(40)  NOT NULL,
  target_id     VARCHAR(100) NULL,                           -- the original page, record or job order
  section       VARCHAR(40)  NOT NULL,
  op            VARCHAR(10)  NOT NULL DEFAULT 'update',
  title         VARCHAR(300) NULL,
  place         VARCHAR(400) NOT NULL,                       -- in words: Design Studio > Page designs > Home > Hero
  places        JSON         NULL,
  saved_id      CHAR(36)     NULL,                           -- page designs: the saved design that holds it (design_saved)
  version       INT UNSIGNED NOT NULL DEFAULT 1,
  description   TEXT         NULL,
  extra         TEXT         NULL,
  person_id     CHAR(36)     NOT NULL,
  person_name   VARCHAR(200) NOT NULL,
  person_code   VARCHAR(20)  NOT NULL,
  group_id      CHAR(36)     NULL,
  group_code    VARCHAR(20)  NULL,
  group_name    VARCHAR(120) NULL,
  job_id        CHAR(36)     NULL,
  job_code      VARCHAR(20)  NULL,
  job_title     VARCHAR(160) NULL,
  request_id    CHAR(36)     NULL,
  project_code  VARCHAR(30)  NULL,
  approved_by   CHAR(36)     NOT NULL,
  approver_name VARCHAR(200) NOT NULL,
  approver_code VARCHAR(20)  NOT NULL,
  approved_at   DATETIME(6)  NOT NULL,
  state         VARCHAR(10)  NOT NULL DEFAULT 'draft',       -- draft | published | removed
  published_at  DATETIME(6)  NULL,
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY approved_drafts_place_idx (kind, section, state),
  KEY approved_drafts_person_idx (person_id),
  KEY approved_drafts_job_idx (job_id),
  KEY approved_drafts_revision_idx (revision_id),
  UNIQUE KEY approved_drafts_saved_uq (saved_id),
  CONSTRAINT approved_drafts_state_chk CHECK (state IN ('draft', 'published', 'removed'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Version 1 is what was approved and never changes; every later change of the draft is a new version.
CREATE TABLE IF NOT EXISTS approved_draft_versions (
  draft_id   CHAR(36)     NOT NULL,
  version    INT UNSIGNED NOT NULL,
  data       JSON         NULL,
  note       VARCHAR(300) NULL,
  by_id      CHAR(36)     NULL,
  by_name    VARCHAR(200) NULL,
  created_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (draft_id, version),
  CONSTRAINT approved_draft_versions_fk FOREIGN KEY (draft_id) REFERENCES approved_drafts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- What a job order asks for, line by line, so that it can be compared with what was done.
CREATE TABLE IF NOT EXISTS job_tasks (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  job_id     CHAR(36)     NOT NULL,
  body       VARCHAR(500) NOT NULL,
  person_id  CHAR(36)     NULL,                              -- one person's; empty: everybody in the job order
  sort       INT          NOT NULL DEFAULT 0,
  done_at    DATETIME(6)  NULL,
  done_by    CHAR(36)     NULL,
  done_name  VARCHAR(200) NULL,
  KEY job_tasks_job_idx (job_id, sort),
  CONSTRAINT job_tasks_job_fk FOREIGN KEY (job_id) REFERENCES job_orders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Which of those lines a submission answers.
CREATE TABLE IF NOT EXISTS revision_tasks (
  revision_id CHAR(36)        NOT NULL,
  task_id     BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (revision_id, task_id),
  CONSTRAINT revision_tasks_rev_fk FOREIGN KEY (revision_id) REFERENCES content_revisions(id) ON DELETE CASCADE,
  CONSTRAINT revision_tasks_task_fk FOREIGN KEY (task_id) REFERENCES job_tasks(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
