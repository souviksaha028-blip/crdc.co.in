-- FILE #972 · see docs/FILE-MAP.md
-- Third addendum §1: "Advance" — promotional pop-up posts shown on the homepage only (api/lib/Advance.php).
-- Visitors read only published posts inside their start/end dates (Policy); everything else is the administrator's.
CREATE TABLE IF NOT EXISTS advance_posts (
  id          CHAR(36)      NOT NULL PRIMARY KEY,
  title       VARCHAR(160)  NOT NULL,
  body        TEXT          NULL,                    -- plain text; blank lines start new paragraphs
  image       VARCHAR(1000) NULL,                    -- the site's own picture or a media-library picture
  image_alt   VARCHAR(300)  NULL,
  link_url    VARCHAR(1000) NULL,                    -- a page of this site, or https://…
  link_label  VARCHAR(80)   NULL,
  status      VARCHAR(10)   NOT NULL DEFAULT 'draft',
  priority    INT           NOT NULL DEFAULT 0,      -- lower first
  starts_at   DATETIME(6)   NULL,                    -- UTC; empty: from publishing
  ends_at     DATETIME(6)   NULL,                    -- UTC; empty: no end
  created_by  CHAR(36)      NULL,
  created_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY advance_posts_live_idx (status, priority),
  CONSTRAINT advance_posts_status_chk CHECK (status IN ('draft', 'published')),
  CONSTRAINT advance_posts_dates_chk CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
