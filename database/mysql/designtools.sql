-- FILE #975 · Design Studio: each person's working drafts, saved block templates, and saved page designs · see docs/FILE-MAP.md
-- Run by api/setup.php (safe to run again). Adds 4 tables: design_drafts, design_templates,
-- design_saved, design_marks. Not served by the data API:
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

-- Saved Designs: whole page designs kept under a name (api/lib/DesignLibrary.php). Published versions stay in content_versions.
CREATE TABLE IF NOT EXISTS design_saved (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  name         VARCHAR(80)  NOT NULL,
  kind         VARCHAR(10)  NOT NULL,                       -- draft (its maker's only) | template (for everybody who designs)
  design_key   VARCHAR(100) NOT NULL,                       -- the page it was made for: design:home, design:page:<slug>...
  data         JSON         NOT NULL,                       -- the whole page design
  version      INT UNSIGNED NOT NULL DEFAULT 1,             -- goes up with every save, like in design_drafts
  created_by   CHAR(36)     NULL,
  deleted_at   DATETIME(6)  NULL,                           -- deleted designs can be restored
  created_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY design_saved_list_idx (kind, created_by, updated_at),
  CONSTRAINT design_saved_kind_chk CHECK (kind IN ('draft', 'template'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A name for, or the removal from the library of, a design that is kept elsewhere (a published version, a working draft).
CREATE TABLE IF NOT EXISTS design_marks (
  ref          VARCHAR(160) NOT NULL PRIMARY KEY,           -- version:<n>, rev:<id>, draft:<user>:<page>
  name         VARCHAR(80)  NULL,
  deleted_at   DATETIME(6)  NULL,
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
