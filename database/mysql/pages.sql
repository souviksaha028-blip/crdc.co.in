-- FILE #974 · Pages created in the Design Studio (page.html?p=<slug>) · see docs/FILE-MAP.md
-- Run by api/setup.php (safe to run again). Adds 1 table: site_pages. Not served by the data API: every read and
-- write goes through functions/v1/pages (api/lib/Pages.php). A page's design is the site setting 'design:page:<slug>'.
-- Deleting a page only marks it deleted (it can be restored); its address stays reserved.
CREATE TABLE IF NOT EXISTS site_pages (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  slug         VARCHAR(60)  NOT NULL,                       -- the web address: page.html?p=<slug>; never changes
  title        VARCHAR(120) NOT NULL,
  description  VARCHAR(300) NULL,
  status       VARCHAR(10)  NOT NULL DEFAULT 'draft',       -- draft | published | deleted
  copied_from  VARCHAR(80)  NULL,                           -- the design id it was duplicated from
  created_by   CHAR(36)     NULL,
  updated_by   CHAR(36)     NULL,
  deleted_at   DATETIME(6)  NULL,
  created_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY site_pages_slug_key (slug),
  CONSTRAINT site_pages_status_chk CHECK (status IN ('draft', 'published', 'deleted')),
  CONSTRAINT site_pages_slug_chk CHECK (slug REGEXP '^[a-z0-9][a-z0-9-]{0,59}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
