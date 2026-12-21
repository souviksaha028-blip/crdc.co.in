-- FILE #940 · Site structure: main headings, subheadings and the website menu · see docs/FILE-MAP.md
-- One tree for the whole site. Top-level rows are the main headings (the four content folders
-- Research, Art, Institution and Learn, plus any heading the administrator adds); their children
-- are the subheadings that open a page, list posts of their own, or link elsewhere.
-- The public menu, the admin folders and the generic category pages are all built from this table
-- (api/lib/Structure.php). entries.category_id ties a post to its subheading (added by api/setup.php).
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS site_categories (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  parent_id       CHAR(36)     NULL,                     -- NULL: a main heading
  folder          VARCHAR(20)  NULL,                     -- research | art | institution | learn: the four fixed admin folders (main headings only)
  title           VARCHAR(120) NOT NULL,
  slug            VARCHAR(80)  NOT NULL,                 -- unique across the site: /pages/topic/topic.html?c=<slug>
  nav_note        VARCHAR(160) NULL,                     -- the short line under the link in the menu
  description     TEXT         NULL,                     -- shown at the top of the category page
  kind            VARCHAR(12)  NOT NULL DEFAULT 'posts', -- heading | page (a built-in page) | posts (its own posts) | link
  href            VARCHAR(300) NULL,                     -- page: e.g. research.html ; link: https://...
  collection      VARCHAR(41)  NULL,                     -- page: the built-in content type it shows (research, faqs...), for the admin folders
  admin_href      VARCHAR(300) NULL,                     -- page: the admin screen that manages it, e.g. artworks.html
  sort            INT          NOT NULL DEFAULT 0,
  in_nav          TINYINT(1)   NOT NULL DEFAULT 1,       -- shown in the website menu
  status          VARCHAR(12)  NOT NULL DEFAULT 'published',
  seo_title       VARCHAR(160) NULL,
  seo_description VARCHAR(300) NULL,
  builtin         TINYINT(1)   NOT NULL DEFAULT 0,       -- made by CRDC: may be renamed, hidden or moved, not deleted
  created_by      CHAR(36)     NULL,
  created_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY site_categories_slug_uq (slug),
  UNIQUE KEY site_categories_folder_uq (folder),
  KEY site_categories_parent_idx (parent_id, sort),
  CONSTRAINT site_categories_kind_chk CHECK (kind IN ('heading', 'page', 'posts', 'link')),
  CONSTRAINT site_categories_status_chk CHECK (status IN ('draft', 'published')),
  CONSTRAINT site_categories_folder_chk CHECK (folder IS NULL OR folder IN ('research', 'art', 'institution', 'learn')),
  CONSTRAINT site_categories_parent_fk FOREIGN KEY (parent_id) REFERENCES site_categories(id) ON DELETE RESTRICT,
  CONSTRAINT site_categories_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
