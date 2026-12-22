-- FILE #975 · Design Studio: each person's working drafts, and saved block templates · see docs/FILE-MAP.md
-- Run by api/setup.php (safe to run again). Adds 2 tables: design_drafts, design_templates. Not served by the data API:
-- every read and write goes through functions/v1/studio (api/lib/Studio.php). Nothing here is shown to visitors.
CREATE TABLE IF NOT EXISTS design_drafts (
  user_id      CHAR(36)     NOT NULL,                       -- a draft belongs to one person
  design_key   VARCHAR(100) NOT NULL,                       -- the site setting it is for: design:home, design:about, design:page:<slug>
  data         JSON         NOT NULL,                       -- the design being worked on
  base_hash    CHAR(64)     NOT NULL,                       -- fingerprint of the published design it was started from
  version      INT UNSIGNED NOT NULL DEFAULT 1,             -- goes up with every save: two devices cannot overwrite each other unseen
  created_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (user_id, design_key),
  CONSTRAINT design_drafts_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS design_templates (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  name         VARCHAR(80)  NOT NULL,
  kind         VARCHAR(10)  NOT NULL,                       -- block | section
  data         JSON         NOT NULL,                       -- a small design: one section, its added content and its changes
  created_by   CHAR(36)     NULL,
  deleted_at   DATETIME(6)  NULL,                           -- deleted templates can be restored
  created_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY design_templates_name_idx (deleted_at, name),
  CONSTRAINT design_templates_kind_chk CHECK (kind IN ('block', 'section'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
