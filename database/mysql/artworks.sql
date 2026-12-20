-- FILE #928 · Artwork categories and series (Artwork Management) · see docs/FILE-MAP.md
-- Visitors browse ARTWORK CATEGORY -> ARTWORK SERIES -> INDIVIDUAL ARTWORKS.
-- Both tables are public website content: staff save drafts, the administrator approves (api/lib/Review.php).
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS artwork_categories (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  slug        VARCHAR(255) NOT NULL,
  title       VARCHAR(300) NOT NULL,
  summary     TEXT         NULL,
  description MEDIUMTEXT   NULL,
  cover       TEXT         NULL,
  founders    TINYINT(1)   NOT NULL DEFAULT 0,      -- 1: one of the Founders' Artwork categories (A, B, C… in sort order)
  status      VARCHAR(10)  NOT NULL DEFAULT 'draft',
  sort        INT          NOT NULL DEFAULT 0,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY artwork_categories_slug_uq (slug),
  CONSTRAINT artwork_categories_status_chk CHECK (status IN ('draft', 'published', 'archived'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS artwork_series (
  id               CHAR(36)     NOT NULL PRIMARY KEY,
  slug             VARCHAR(255) NOT NULL,
  category_id      CHAR(36)     NULL,
  title            VARCHAR(300) NOT NULL,
  artist           VARCHAR(255) NULL,
  year             VARCHAR(40)  NULL,            -- a year or a span, e.g. "2019–2023"
  artist_statement MEDIUMTEXT   NULL,            -- shown before the series' artworks
  introduction     MEDIUMTEXT   NULL,
  concept          MEDIUMTEXT   NULL,
  cover            TEXT         NULL,
  photos           JSON         NOT NULL,        -- [{src, caption}]
  videos           JSON         NOT NULL,        -- [{src, caption, poster}]
  related_research JSON         NOT NULL,        -- research entry slugs
  related_artworks JSON         NOT NULL,        -- artwork ids outside this series
  status           VARCHAR(10)  NOT NULL DEFAULT 'draft',
  sort             INT          NOT NULL DEFAULT 0,
  created_at       DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at       DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY artwork_series_slug_uq (slug),
  KEY artwork_series_category_idx (category_id, sort),
  CONSTRAINT artwork_series_status_chk CHECK (status IN ('draft', 'published', 'archived')),
  CONSTRAINT artwork_series_category_fk FOREIGN KEY (category_id) REFERENCES artwork_categories(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
