-- FILE #927 · Media Library and the CRDC Creative Editor (originals, edited versions, video jobs) · see docs/FILE-MAP.md
--
-- Every image, video and document uploaded in the administration panel is recorded here.
--   * An ORIGINAL is the file exactly as it was uploaded (media bucket, folder originals/). It is never
--     overwritten: edits are saved as separate files (folder edited/) that point back to it.
--   * A DERIVATIVE (original_id set) is an edited version made in the Creative Editor. recipe keeps the
--     edits (crop, colour, text...), so the administrator can compare it with the original.
--   * Where a file is used on the website is worked out from the content itself (Media::usage), so it
--     can never be out of date.
-- Safe to run again: api/setup.php runs it on every setup.

CREATE TABLE IF NOT EXISTS media_assets (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  bucket        VARCHAR(20)  NOT NULL DEFAULT 'media',
  path          VARCHAR(900) NOT NULL,              -- e.g. originals/2026-12/abc-photo.jpg
  url           TEXT         NULL,                  -- public address used in the content
  kind          VARCHAR(10)  NOT NULL,              -- image, video, audio, document
  mime          VARCHAR(100) NULL,
  size_bytes    BIGINT       NOT NULL DEFAULT 0,
  width         INT          NULL,
  height        INT          NULL,
  duration_s    DECIMAL(10,2) NULL,
  name          VARCHAR(300) NULL,                  -- the file name as uploaded
  title         VARCHAR(300) NULL,
  alt           VARCHAR(500) NULL,
  caption       TEXT         NULL,
  section       VARCHAR(40)  NULL,                  -- the part of the website it was uploaded for (journal, web_home...)
  original_id   CHAR(36)     NULL,                  -- set on edited versions: the untouched original
  parent_id     CHAR(36)     NULL,                  -- the version this one was edited from
  recipe        JSON         NULL,                  -- the edits made in the Creative Editor
  role          VARCHAR(12)  NOT NULL DEFAULT 'original',   -- original, edited, poster, thumbnail, render
  status        VARCHAR(12)  NOT NULL DEFAULT 'active',     -- active, archived
  uploaded_by   CHAR(36)     NULL,
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY media_assets_kind_idx (kind, status, created_at),
  KEY media_assets_original_idx (original_id),
  KEY media_assets_uploader_idx (uploaded_by, created_at),
  KEY media_assets_section_idx (section, created_at),
  KEY media_assets_path_idx (path(191)),
  CONSTRAINT media_assets_kind_chk CHECK (kind IN ('image', 'video', 'audio', 'document')),
  CONSTRAINT media_assets_role_chk CHECK (role IN ('original', 'edited', 'poster', 'thumbnail', 'render')),
  CONSTRAINT media_assets_status_chk CHECK (status IN ('active', 'archived'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Video edits that need the server (trim, crop, colour, speed... rendered with ffmpeg by api/cron.php).
CREATE TABLE IF NOT EXISTS media_jobs (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  asset_id    CHAR(36)     NOT NULL,                -- the original video
  result_id   CHAR(36)     NULL,                    -- the rendered version, when finished
  recipe      JSON         NOT NULL,
  status      VARCHAR(12)  NOT NULL DEFAULT 'queued',   -- queued, running, done, failed, unsupported
  progress    INT          NOT NULL DEFAULT 0,          -- 0..100
  message     TEXT         NULL,
  requested_by CHAR(36)    NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY media_jobs_status_idx (status, created_at),
  CONSTRAINT media_jobs_status_chk CHECK (status IN ('queued', 'running', 'done', 'failed', 'unsupported'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
