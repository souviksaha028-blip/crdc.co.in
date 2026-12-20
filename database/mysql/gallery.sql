-- FILE #942 · Gallery: pictures collected automatically from published website content · see docs/FILE-MAP.md
-- The Gallery is not a second copy of the pictures: each row points at a picture that already belongs to
-- published content (an artwork, an exhibition, a commission in the portfolio, a collaborator, a gallery post).
-- Admin → Gallery collects new pictures (functions/v1/gallery sync); the administrator features, hides,
-- orders and re-captions them here. A picture whose content is no longer public is never shown.
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS gallery_items (
  id          CHAR(36)      NOT NULL PRIMARY KEY,
  source      VARCHAR(20)   NOT NULL,                  -- artwork, exhibition, commission, collaborator, gallery, student
  source_id   CHAR(36)      NOT NULL,                  -- the row the picture belongs to
  src         VARCHAR(1000) NOT NULL,                  -- the picture's address, as stored on that row
  src_hash    CHAR(64)      NOT NULL,                  -- sha256 of src: the same picture is collected once
  caption     VARCHAR(500)  NULL,                      -- CRDC's caption (empty: the caption on the content)
  hidden      TINYINT(1)    NOT NULL DEFAULT 0,
  featured    TINYINT(1)    NOT NULL DEFAULT 0,
  sort        INT           NOT NULL DEFAULT 0,
  created_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY gallery_items_src_uq (src_hash),
  KEY gallery_items_source_idx (source, source_id),
  KEY gallery_items_order_idx (hidden, featured, sort),
  CONSTRAINT gallery_items_source_chk CHECK (source IN ('artwork', 'exhibition', 'commission', 'collaborator', 'gallery', 'student'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
