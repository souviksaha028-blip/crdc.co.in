-- FILE #971 · Uploaded fonts (addendum section 16) · see docs/FILE-MAP.md
-- A font family the administrator (or staff with fonts.upload) uploaded. Each file is one real weight and style
-- (or a range, for a variable font), so the website only ever offers weights and styles that actually exist.
-- The files are kept with random names in the media store (outside public_html) and served as fonts only.
-- Not in the data API (Policy): reached only through functions/v1/fonts. The public list of enabled fonts
-- is written by the server into site_settings 'fonts' after every change.
CREATE TABLE IF NOT EXISTS fonts (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  css_name      VARCHAR(20)  NOT NULL,                 -- the name used in CSS, made by the server: cf-xxxxxxxx (never the display name)
  display_name  VARCHAR(80)  NOT NULL,
  category      VARCHAR(10)  NOT NULL DEFAULT 'sans',  -- fallback family: serif | sans | display | mono | script
  enabled       TINYINT(1)   NOT NULL DEFAULT 1,
  licence_note  VARCHAR(300) NULL,                     -- where the font came from / its licence, as entered
  uploaded_by   CHAR(36)     NULL,
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY fonts_css_uq (css_name),
  CONSTRAINT fonts_category_chk CHECK (category IN ('serif', 'sans', 'display', 'mono', 'script'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS font_files (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  font_id       CHAR(36)     NOT NULL,
  weight_min    SMALLINT     NOT NULL,                 -- 100..900; the same as weight_max for an ordinary (static) font
  weight_max    SMALLINT     NOT NULL,
  style         VARCHAR(6)   NOT NULL DEFAULT 'normal',   -- normal | italic
  format        VARCHAR(5)   NOT NULL,                 -- woff2 | woff | ttf | otf (from the file's own signature)
  path          VARCHAR(120) NOT NULL,                 -- media store path: fonts/<random>.<ext>
  original_name VARCHAR(200) NULL,
  bytes         INT          NOT NULL,
  sha256        CHAR(64)     NOT NULL,
  checked       VARCHAR(10)  NOT NULL DEFAULT 'file',  -- file: weight and style read from the font itself | stated: as chosen at upload
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY font_files_uq (font_id, weight_min, style),
  KEY font_files_font_idx (font_id),
  CONSTRAINT font_files_font_fk FOREIGN KEY (font_id) REFERENCES fonts (id) ON DELETE CASCADE,
  CONSTRAINT font_files_weight_chk CHECK (weight_min BETWEEN 1 AND 1000 AND weight_max BETWEEN weight_min AND 1000),
  CONSTRAINT font_files_style_chk CHECK (style IN ('normal', 'italic')),
  CONSTRAINT font_files_format_chk CHECK (format IN ('woff2', 'woff', 'ttf', 'otf'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
