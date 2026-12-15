-- FILE #929 · Collaboration Management: collaborators and their profession categories · see docs/FILE-MAP.md
-- A collaborator does not need a CRDC login. Typing a profession files the collaborator under a
-- profession category, created automatically when the profile is published; spelling, capitals and
-- simple plurals ("photographer", "Photographers ") land in the same category (norm_key).
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS professions (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  norm_key    VARCHAR(120) NOT NULL,          -- lower case, single spaces, no punctuation, singular
  slug        VARCHAR(140) NOT NULL,
  description TEXT         NULL,
  sort        INT          NOT NULL DEFAULT 0,
  merged_into CHAR(36)     NULL,            -- a merged category stays as an alias of the one it went into
  created_by  CHAR(36)     NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY professions_norm_uq (norm_key),
  UNIQUE KEY professions_slug_uq (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collaborators (
  id                 CHAR(36)     NOT NULL PRIMARY KEY,
  slug               VARCHAR(255) NOT NULL,
  name               VARCHAR(255) NOT NULL,
  profession         VARCHAR(120) NULL,          -- as typed; profession_id is the category it belongs to
  profession_id      CHAR(36)     NULL,
  organisation       VARCHAR(255) NULL,
  biography          MEDIUMTEXT   NULL,
  photo              TEXT         NULL,
  location           VARCHAR(255) NULL,
  website            VARCHAR(500) NULL,
  social             JSON         NOT NULL,      -- [{label, url}]
  description        MEDIUMTEXT   NULL,          -- the collaboration, in short
  start_date         DATE         NULL,
  collab_status      VARCHAR(20)  NOT NULL DEFAULT 'active',
  -- the story page
  story              MEDIUMTEXT   NULL,
  their_work         MEDIUMTEXT   NULL,
  contribution       MEDIUMTEXT   NULL,          -- what they brought
  crdc_contribution  MEDIUMTEXT   NULL,          -- what CRDC brought
  projects_completed MEDIUMTEXT   NULL,
  projects_ongoing   MEDIUMTEXT   NULL,
  future_plans       MEDIUMTEXT   NULL,
  photos             JSON         NOT NULL,      -- [{src, caption, public, featured}] featured = may appear on the homepage
  videos             JSON         NOT NULL,      -- [{src, caption}]
  works              JSON         NOT NULL,      -- [{src, caption}] their own work
  status             VARCHAR(10)  NOT NULL DEFAULT 'draft',
  featured           TINYINT(1)   NOT NULL DEFAULT 0,   -- "Our Collaborators" on the homepage
  sort               INT          NOT NULL DEFAULT 0,
  created_at         DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at         DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY collaborators_slug_uq (slug),
  KEY collaborators_profession_idx (profession_id, sort),
  CONSTRAINT collaborators_status_chk CHECK (status IN ('draft', 'published', 'archived')),
  CONSTRAINT collaborators_collab_status_chk CHECK (collab_status IN ('active', 'ongoing', 'completed', 'paused', 'past')),
  CONSTRAINT collaborators_profession_fk FOREIGN KEY (profession_id) REFERENCES professions(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
