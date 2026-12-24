-- FILE #981 · DATABASE: My Gallery (private pictures of artist collaborators and students) and who may use it · see docs/FILE-MAP.md
-- Read and written only through functions/v1/my-gallery (api/lib/MyGallery.php). Never served by the data API.

-- What the administrator switched on or off. who: 'artist' or 'student' (the setting of the whole group), or one person's id.
CREATE TABLE IF NOT EXISTS my_gallery_access (
  who        VARCHAR(36) NOT NULL PRIMARY KEY,
  gallery    TINYINT(1)  NOT NULL DEFAULT 1,
  editor     TINYINT(1)  NOT NULL DEFAULT 1,                 -- the CRDC image editor inside My Gallery
  updated_by CHAR(36)    NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Files are in the private storage folder gallery/<user>/. An edited picture is a new file that points to its original.
CREATE TABLE IF NOT EXISTS my_gallery_items (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  no          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,   -- shown as CRDC-PIC-00001
  user_id     CHAR(36)     NOT NULL,
  original_id CHAR(36)     NULL,
  path        VARCHAR(500) NOT NULL UNIQUE,
  thumb       VARCHAR(500) NULL,
  name        VARCHAR(300) NULL,
  title       VARCHAR(300) NULL,
  alt         VARCHAR(500) NULL,
  caption     VARCHAR(2000) NULL,
  mime        VARCHAR(60)  NOT NULL,
  size_bytes  BIGINT UNSIGNED NOT NULL DEFAULT 0,              -- picture and small picture together
  width       INT UNSIGNED NULL,
  height      INT UNSIGNED NULL,
  recipe      LONGTEXT     NULL,                               -- what was done in the editor, to go on from there
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY my_gallery_items_user_idx (user_id, created_at),
  KEY my_gallery_items_original_idx (original_id),
  CONSTRAINT my_gallery_items_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT my_gallery_items_original_fk FOREIGN KEY (original_id) REFERENCES my_gallery_items(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
