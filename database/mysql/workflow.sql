-- FILE #926 · Drafts, approvals and version history for website content · see docs/FILE-MAP.md
--
-- Employees and collaborators never change the public website directly. Their work is saved here as a
-- draft (content_revisions), submitted for approval, and only the administrator publishes it.
-- Every published state is kept in content_versions, so earlier versions can be compared and restored,
-- and content deleted from the administration panel can be recovered.
-- Safe to run again: api/setup.php runs it on every setup.

CREATE TABLE IF NOT EXISTS content_revisions (
  id             CHAR(36)     NOT NULL PRIMARY KEY,
  kind           VARCHAR(40)  NOT NULL,              -- entries, artworks, services, service_categories, courses, site_settings, import
  target_id      VARCHAR(100) NULL,                  -- row id, or the settings key; NULL for something new
  section        VARCHAR(40)  NOT NULL,              -- permission category, e.g. content, research, web_home
  op             VARCHAR(10)  NOT NULL DEFAULT 'update',
  title          VARCHAR(300) NULL,
  base           JSON         NULL,                  -- the live version when the draft was started
  data           JSON         NULL,                  -- the proposed version
  status         VARCHAR(30)  NOT NULL DEFAULT 'draft',
  author_id      CHAR(36)     NOT NULL,
  author_comment TEXT         NULL,
  admin_feedback TEXT         NULL,
  submitted_at   DATETIME(6)  NULL,
  reviewed_by    CHAR(36)     NULL,
  reviewed_at    DATETIME(6)  NULL,
  published_version_id BIGINT UNSIGNED NULL,
  history        JSON         NULL,                  -- [{at, by, status, note}] every step of this submission
  created_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY content_revisions_status_idx (status, submitted_at),
  KEY content_revisions_target_idx (kind, target_id),
  KEY content_revisions_author_idx (author_id, updated_at),
  CONSTRAINT content_revisions_op_chk CHECK (op IN ('create', 'update', 'delete', 'import')),
  CONSTRAINT content_revisions_status_chk CHECK (status IN ('draft', 'pending', 'changes_requested', 'rejected', 'approved', 'admin_draft', 'withdrawn', 'discarded')),
  CONSTRAINT content_revisions_author_fk FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS content_versions (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind        VARCHAR(40)  NOT NULL,
  target_id   VARCHAR(100) NOT NULL,
  section     VARCHAR(40)  NULL,
  title       VARCHAR(300) NULL,
  data        JSON         NULL,                     -- the whole row (or settings value) at that moment; NULL = deleted
  action      VARCHAR(30)  NOT NULL,                 -- original, published, edited, deleted, restored
  revision_id CHAR(36)     NULL,
  actor_id    CHAR(36)     NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY content_versions_target_idx (kind, target_id, id),
  KEY content_versions_action_idx (action, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
