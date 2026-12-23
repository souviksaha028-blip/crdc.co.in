-- FILE #919 · Hostinger database tables (MySQL / MariaDB) · see docs/FILE-MAP.md
-- ============================================================================
-- CRDC — Database schema for Hostinger (MySQL 8.0+ or MariaDB 10.6+)
-- ----------------------------------------------------------------------------
-- The MySQL version of supabase/schema.sql. Same tables, same column names,
-- so the data copies across one to one (see database/migrate/).
--
-- What changes compared with Supabase / PostgreSQL
--   * Logins: Supabase's auth.users becomes the `users` table here, with
--     `auth_sessions`, `auth_tokens` and `login_attempts` for sign-in,
--     email confirmation, password reset and brute-force limits. Existing
--     bcrypt password hashes copy over unchanged (PHP password_verify reads them).
--   * Row Level Security does not exist in MySQL. Every rule in the Supabase
--     policies (customers see their own records, staff by role_permissions)
--     is enforced by the PHP backend in api/ instead.
--   * uuid -> CHAR(36), jsonb -> JSON, text[] -> JSON array,
--     timestamptz -> DATETIME(6) stored in UTC (the backend sets time_zone '+00:00').
--   * Defaults that need code (uuid ids, CRDC-B-26-XXXXXXX codes, invoice
--     numbers, JSON '[]' / '{}' values) are filled in by the backend. JSON
--     columns have no default on purpose: MySQL and MariaDB disagree on the syntax.
--   * Database functions and triggers (slots, holds, finalize_payment, quote
--     totals, tax) become PHP functions running inside transactions.
--   * No double booking: PostgreSQL's exclusion constraint has no MySQL
--     equivalent. The backend takes a lock on the booking_settings row
--     (SELECT ... FOR UPDATE) before checking for overlaps and inserting,
--     so two bookings can never be written for the same time.
--
-- Safe to run on an empty database. Uses only features both MySQL 8.0.16+
-- and MariaDB 10.6+ support, so it works whichever one Hostinger provides.
-- ============================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET time_zone = '+00:00';

-- ------------------------------------------------------------------ logins --
CREATE TABLE IF NOT EXISTS users (
  id                 CHAR(36)     NOT NULL PRIMARY KEY,
  email              VARCHAR(255) NULL,            -- NULL only for Supabase anonymous users carried over
  password_hash      VARCHAR(255) NULL,            -- bcrypt; NULL = no password set yet
  email_confirmed_at DATETIME(6)  NULL,
  user_metadata      JSON         NULL,            -- {full_name, phone} given at sign-up
  last_sign_in_at    DATETIME(6)  NULL,
  created_at         DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at         DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY users_email_uq (email)                 -- case-insensitive (utf8mb4_unicode_ci)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Signed-in browsers. The cookie holds a random token; only its SHA-256 is stored.
CREATE TABLE IF NOT EXISTS auth_sessions (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  user_id      CHAR(36)     NOT NULL,
  token_hash   CHAR(64)     NOT NULL,
  user_agent   VARCHAR(255) NULL,
  ip           VARCHAR(45)  NULL,
  created_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  last_seen_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  expires_at   DATETIME(6)  NOT NULL,
  active_at    DATETIME(6)  NULL,                         -- last genuine activity: signed out after the inactivity time (api/lib/Sessions.php)
  UNIQUE KEY auth_sessions_token_uq (token_hash),
  KEY auth_sessions_user_idx (user_id),
  CONSTRAINT auth_sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One-time links sent by email (confirm address, reset password). SHA-256 of the token only.
CREATE TABLE IF NOT EXISTS auth_tokens (
  id         CHAR(36)    NOT NULL PRIMARY KEY,
  user_id    CHAR(36)    NOT NULL,
  purpose    VARCHAR(20) NOT NULL,
  token_hash CHAR(64)    NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  used_at    DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY auth_tokens_token_uq (token_hash),
  KEY auth_tokens_user_idx (user_id, purpose),
  CONSTRAINT auth_tokens_purpose_chk CHECK (purpose IN ('confirm_email', 'reset_password', 'login_otp')),
  CONSTRAINT auth_tokens_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sign-in and form attempts, for rate limits (by email and by IP).
CREATE TABLE IF NOT EXISTS login_attempts (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bucket     VARCHAR(255)    NOT NULL,            -- e.g. 'login:email:a@b.c' or 'login:ip:1.2.3.4'
  succeeded  TINYINT(1)      NOT NULL DEFAULT 0,
  created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY login_attempts_bucket_idx (bucket, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------- roles & profiles --
CREATE TABLE IF NOT EXISTS role_permissions (
  role VARCHAR(20) NOT NULL,
  perm VARCHAR(20) NOT NULL,
  PRIMARY KEY (role, perm),
  CONSTRAINT role_permissions_role_chk CHECK (role IN ('staff', 'editor', 'manager', 'admin')),
  CONSTRAINT role_permissions_perm_chk CHECK (perm IN ('content', 'bookings', 'shop', 'pricing', 'customers', 'analytics', 'settings', 'requests', 'education'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO role_permissions (role, perm) VALUES
  ('admin','content'),('admin','bookings'),('admin','shop'),('admin','pricing'),('admin','customers'),('admin','analytics'),('admin','settings'),('admin','requests'),('admin','education'),
  ('manager','bookings'),('manager','shop'),('manager','pricing'),('manager','customers'),('manager','analytics'),('manager','requests'),('manager','education'),
  ('editor','content'),('editor','analytics'),
  ('staff','bookings'),('staff','requests');

CREATE TABLE IF NOT EXISTS profiles (
  id               CHAR(36)     NOT NULL PRIMARY KEY,
  email            VARCHAR(255) NULL,
  full_name        TEXT         NULL,
  phone            VARCHAR(50)  NULL,
  country          VARCHAR(100) NULL,
  timezone         VARCHAR(64)  NULL DEFAULT 'Asia/Kolkata',
  address          JSON         NOT NULL,
  role             VARCHAR(20)  NOT NULL DEFAULT 'customer',
  permissions      TEXT         NULL,           -- staff only: allowed actions, e.g. 'content.view,content.create' (api/lib/Access.php); NULL = their role's defaults
  designation      VARCHAR(120) NULL,           -- staff only: job title shown in the admin area
  staff_type       VARCHAR(20)  NULL,           -- staff only: 'employee' or 'collaborator'
  is_active        TINYINT(1)   NOT NULL DEFAULT 1,   -- 0 = deactivated by the administrator: cannot sign in
  password_change_required TINYINT(1) NOT NULL DEFAULT 0,  -- no longer used (staff keep the password the administrator gave; see staff_passwords)
  marketing_opt_in TINYINT(1)   NOT NULL DEFAULT 0,
  created_at       DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at       DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY profiles_email_idx (email),
  CONSTRAINT profiles_role_chk CHECK (role IN ('customer', 'staff', 'editor', 'manager', 'admin')),
  CONSTRAINT profiles_user_fk FOREIGN KEY (id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------------- settings --
CREATE TABLE IF NOT EXISTS site_settings (
  `key`      VARCHAR(100) NOT NULL PRIMARY KEY,
  value      JSON         NOT NULL,
  updated_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  updated_by CHAR(36)     NULL,
  CONSTRAINT site_settings_user_fk FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Replaces PostgreSQL sequences (invoice numbers). Bumped inside a transaction.
CREATE TABLE IF NOT EXISTS counters (
  name  VARCHAR(50)     NOT NULL PRIMARY KEY,
  value BIGINT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO counters (name, value) VALUES ('invoice', 0);

-- ---------------------------------------------------------------- entries --
-- Journal, research, concepts, gallery, publications, exhibitions, timeline,
-- encyclopedia, library, interviews and FAQs. Public when status is published
-- or scheduled and COALESCE(publish_at, created_at) <= now (checked in PHP).
CREATE TABLE IF NOT EXISTS entries (
  id         CHAR(36)     NOT NULL PRIMARY KEY,
  collection VARCHAR(41)  NOT NULL,
  slug       VARCHAR(121) NOT NULL,
  title      TEXT         NOT NULL,
  subtitle   TEXT         NULL,
  summary    TEXT         NULL,
  body       MEDIUMTEXT   NULL,
  cover      TEXT         NULL,
  gallery    JSON         NOT NULL,
  tags       JSON         NOT NULL,               -- array of strings (text[] in Postgres)
  category   VARCHAR(255) NULL,
  data       JSON         NOT NULL,
  status     VARCHAR(20)  NOT NULL DEFAULT 'draft',
  publish_at DATETIME(6)  NULL,
  sort       INT          NOT NULL DEFAULT 0,
  author_id  CHAR(36)     NULL,
  created_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY entries_collection_slug_uq (collection, slug),
  KEY entries_collection_idx (collection, status, publish_at),
  CONSTRAINT entries_status_chk CHECK (status IN ('draft', 'scheduled', 'published', 'archived')),
  CONSTRAINT entries_author_fk FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------ consultancy --
CREATE TABLE IF NOT EXISTS service_categories (
  id        CHAR(36)     NOT NULL PRIMARY KEY,
  slug      VARCHAR(255) NOT NULL,
  title     TEXT         NOT NULL,
  summary   TEXT         NULL,
  body      MEDIUMTEXT   NULL,
  image     TEXT         NULL,
  is_active TINYINT(1)   NOT NULL DEFAULT 1,
  sort      INT          NOT NULL DEFAULT 0,
  UNIQUE KEY service_categories_slug_uq (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS services (
  id                  CHAR(36)     NOT NULL PRIMARY KEY,
  category            VARCHAR(255) NULL,
  slug                VARCHAR(255) NOT NULL,
  title               TEXT         NOT NULL,
  summary             TEXT         NULL,
  body                MEDIUMTEXT   NULL,
  image               TEXT         NULL,
  duration_min        INT          NOT NULL DEFAULT 60,
  pricing_type        VARCHAR(10)  NOT NULL DEFAULT 'fixed',
  price_paise         INT          NULL,
  hourly_rate_paise   INT          NULL,
  special_price_paise INT          NULL,
  discount_percent    DECIMAL(5,2) NOT NULL DEFAULT 0,
  deposit_percent     DECIMAL(5,2) NOT NULL DEFAULT 100,
  currency            VARCHAR(3)   NOT NULL DEFAULT 'INR',
  modes               JSON         NOT NULL,       -- array: 'online', 'in_person'
  requires_approval   TINYINT(1)   NOT NULL DEFAULT 0,
  max_per_day         INT          NULL,
  buffer_min          INT          NULL,
  is_active           TINYINT(1)   NOT NULL DEFAULT 1,
  sort                INT          NOT NULL DEFAULT 0,
  created_at          DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at          DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  sac                 VARCHAR(8)   NULL,
  gst_rate            DECIMAL(5,2) NULL,
  UNIQUE KEY services_slug_uq (slug),
  KEY services_category_idx (category),
  CONSTRAINT services_duration_chk CHECK (duration_min BETWEEN 10 AND 600),
  CONSTRAINT services_pricing_type_chk CHECK (pricing_type IN ('fixed', 'hourly', 'quote')),
  CONSTRAINT services_prices_chk CHECK ((price_paise IS NULL OR price_paise >= 0) AND (hourly_rate_paise IS NULL OR hourly_rate_paise >= 0) AND (special_price_paise IS NULL OR special_price_paise >= 0)),
  CONSTRAINT services_percent_chk CHECK (discount_percent BETWEEN 0 AND 100 AND deposit_percent BETWEEN 1 AND 100),
  CONSTRAINT services_limits_chk CHECK ((max_per_day IS NULL OR max_per_day > 0) AND (buffer_min IS NULL OR buffer_min >= 0)),
  CONSTRAINT services_tax_chk CHECK ((sac IS NULL OR sac REGEXP '^[0-9]{4,8}$') AND (gst_rate IS NULL OR gst_rate IN (0, 0.25, 3, 5, 18, 40))),
  CONSTRAINT services_category_fk FOREIGN KEY (category) REFERENCES service_categories(slug) ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------- availability rules --
CREATE TABLE IF NOT EXISTS booking_settings (
  id                INT          NOT NULL DEFAULT 1 PRIMARY KEY,
  timezone          VARCHAR(64)  NOT NULL DEFAULT 'Asia/Kolkata',
  slot_interval_min INT          NOT NULL DEFAULT 30,
  buffer_min        INT          NOT NULL DEFAULT 15,
  max_per_day       INT          NOT NULL DEFAULT 6,
  min_notice_hours  INT          NOT NULL DEFAULT 24,
  max_advance_days  INT          NOT NULL DEFAULT 90,
  hold_minutes      INT          NOT NULL DEFAULT 15,
  cancel_hours      INT          NOT NULL DEFAULT 48,
  reschedule_hours  INT          NOT NULL DEFAULT 24,
  daily_breaks      JSON         NOT NULL,
  auto_refund       TINYINT(1)   NOT NULL DEFAULT 0,
  updated_at        DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT booking_settings_single_chk CHECK (id = 1),
  CONSTRAINT booking_settings_values_chk CHECK (slot_interval_min BETWEEN 5 AND 240 AND buffer_min >= 0 AND max_per_day > 0
    AND min_notice_hours >= 0 AND max_advance_days > 0 AND hold_minutes BETWEEN 5 AND 120)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO booking_settings (id, daily_breaks) VALUES (1, '[{"start":"13:00","end":"14:00"}]');

CREATE TABLE IF NOT EXISTS availability_rules (
  id         CHAR(36)   NOT NULL PRIMARY KEY,
  weekday    TINYINT    NOT NULL,                  -- 0 = Sunday
  start_time TIME       NOT NULL,
  end_time   TIME       NOT NULL,
  is_active  TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT availability_rules_weekday_chk CHECK (weekday BETWEEN 0 AND 6),
  CONSTRAINT availability_rules_time_chk CHECK (end_time > start_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS availability_exceptions (
  id         CHAR(36)    NOT NULL PRIMARY KEY,
  date       DATE        NOT NULL,
  kind       VARCHAR(10) NOT NULL,
  start_time TIME        NULL,
  end_time   TIME        NULL,
  note       TEXT        NULL,
  KEY availability_exceptions_date_idx (date),
  CONSTRAINT availability_exceptions_kind_chk CHECK (kind IN ('blocked', 'holiday', 'custom')),
  CONSTRAINT availability_exceptions_custom_chk CHECK (kind <> 'custom' OR (start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------------- bookings --
CREATE TABLE IF NOT EXISTS bookings (
  id                CHAR(36)     NOT NULL PRIMARY KEY,
  code              VARCHAR(30)  NOT NULL,
  kind              VARCHAR(10)  NOT NULL DEFAULT 'standard',   -- 'standard' (booked by the client) or 'custom' (made by CRDC, paid through a private link)
  user_id           CHAR(36)     NULL,                          -- NULL: a custom booking for someone without an account
  service_id        CHAR(36)     NULL,
  service_title     TEXT         NULL,
  mode              VARCHAR(10)  NOT NULL,
  starts_at         DATETIME(6)  NULL,                          -- NULL only for a custom booking still in draft
  ends_at           DATETIME(6)  NULL,
  blocked_until     DATETIME(6)  NULL,
  customer_name     TEXT         NOT NULL,
  customer_email    VARCHAR(255) NOT NULL,
  customer_phone    VARCHAR(50)  NULL,
  customer_timezone VARCHAR(64)  NULL,
  requirement       TEXT         NULL,
  attachments       JSON         NOT NULL,
  amount_paise      INT          NOT NULL DEFAULT 0,            -- the total price
  currency          VARCHAR(3)   NOT NULL DEFAULT 'INR',
  status            VARCHAR(20)  NOT NULL DEFAULT 'pending_payment',
  payment_status    VARCHAR(20)  NOT NULL DEFAULT 'unpaid',
  hold_expires_at   DATETIME(6)  NULL,
  meeting_link      TEXT         NULL,
  admin_notes       TEXT         NULL,
  cancel_reason     TEXT         NULL,
  cancelled_at      DATETIME(6)  NULL,
  rescheduled_from  DATETIME(6)  NULL,
  -- custom bookings (api/lib/CustomBooking.php) --------------------------------
  title                VARCHAR(300) NULL,
  description          MEDIUMTEXT   NULL,
  category             VARCHAR(255) NULL,
  duration_min         INT          NULL,
  client_location      TEXT         NULL,
  client_notes         TEXT         NULL,
  meeting_details      TEXT         NULL,
  special_instructions TEXT         NULL,
  pricing              JSON         NULL,      -- {price_paise, discount, tax, payment_mode, deposit, ...} and the calculated totals
  deposit_paise        INT          NOT NULL DEFAULT 0,
  paid_paise           INT          NOT NULL DEFAULT 0,
  payment_terms        TEXT         NULL,
  payment_deadline     DATETIME(6)  NULL,
  link_token_hash      CHAR(64)     NULL,      -- SHA-256 of the private link's token (the token itself is never stored in plain text)
  link_token_enc       TEXT         NULL,      -- the token, encrypted with the server key, so staff can copy the link again
  link_created_at      DATETIME(6)  NULL,
  link_expires_at      DATETIME(6)  NULL,
  link_sent_at         DATETIME(6)  NULL,
  link_viewed_at       DATETIME(6)  NULL,
  version              INT          NOT NULL DEFAULT 1,
  client_version       INT          NOT NULL DEFAULT 0,    -- the version the client last opened
  change_log           JSON         NULL,      -- [{at, version, by, changes: [...]}]
  client_messages      JSON         NULL,      -- change requests from the client
  created_by           CHAR(36)     NULL,
  assigned_to          CHAR(36)     NULL,
  confirmed_at         DATETIME(6)  NULL,
  created_at        DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at        DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY bookings_code_uq (code),
  UNIQUE KEY bookings_link_uq (link_token_hash),
  KEY bookings_user_idx (user_id, starts_at),
  KEY bookings_time_idx (starts_at),
  KEY bookings_overlap_idx (status, starts_at, blocked_until),   -- used by the overlap check
  KEY bookings_staff_idx (created_by),
  CONSTRAINT bookings_kind_chk CHECK (kind IN ('standard', 'custom')),
  CONSTRAINT bookings_mode_chk CHECK (mode IN ('online', 'in_person')),
  CONSTRAINT bookings_time_chk CHECK (ends_at > starts_at),
  CONSTRAINT bookings_status_chk CHECK (status IN ('pending_payment', 'pending_approval', 'confirmed', 'completed', 'cancelled', 'expired', 'rejected', 'no_show',
    'draft', 'link_generated', 'link_sent', 'viewed', 'change_requested', 'awaiting_payment', 'partially_paid', 'refunded')),
  CONSTRAINT bookings_payment_status_chk CHECK (payment_status IN ('unpaid', 'paid', 'refund_pending', 'refunded', 'not_required', 'partially_paid')),
  CONSTRAINT bookings_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT bookings_service_fk FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------------- artworks --
CREATE TABLE IF NOT EXISTS artworks (
  id             CHAR(36)     NOT NULL PRIMARY KEY,
  slug           VARCHAR(255) NOT NULL,
  title          TEXT         NOT NULL,
  year           INT          NULL,
  medium         TEXT         NULL,
  dimensions     TEXT         NULL,
  material       TEXT         NULL,
  concept        MEDIUMTEXT   NULL,
  description    MEDIUMTEXT   NULL,
  category       VARCHAR(255) NULL,
  series         VARCHAR(255) NULL,
  images         JSON         NOT NULL,
  price_paise    INT          NULL,
  price_mode     VARCHAR(12)  NOT NULL DEFAULT 'on_request',
  currency       VARCHAR(3)   NOT NULL DEFAULT 'INR',
  availability   VARCHAR(15)  NOT NULL DEFAULT 'available',
  reserved_until DATETIME(6)  NULL,
  shipping_info  TEXT         NULL,
  shipping_paise INT          NOT NULL DEFAULT 0,
  coa            TINYINT(1)   NOT NULL DEFAULT 1,
  edition        VARCHAR(255) NULL,
  featured       TINYINT(1)   NOT NULL DEFAULT 0,
  sort           INT          NOT NULL DEFAULT 0,
  status         VARCHAR(10)  NOT NULL DEFAULT 'draft',
  created_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  hsn            VARCHAR(8)   NULL,
  gst_rate       DECIMAL(5,2) NULL,
  -- Artwork Management (database/mysql/artworks.sql has the categories and series) ----------
  artist         VARCHAR(255) NULL,
  story          MEDIUMTEXT   NULL,
  provenance     MEDIUMTEXT   NULL,
  notes          MEDIUMTEXT   NULL,
  category_id    CHAR(36)     NULL,
  series_id      CHAR(36)     NULL,
  st_available       TINYINT(1) NOT NULL DEFAULT 1,   -- five independent status flags
  st_sold_out        TINYINT(1) NOT NULL DEFAULT 0,
  st_part_of_larger  TINYINT(1) NOT NULL DEFAULT 0,
  st_enquiry_image   TINYINT(1) NOT NULL DEFAULT 0,
  st_enquiry_price   TINYINT(1) NOT NULL DEFAULT 0,
  show_price         TINYINT(1) NOT NULL DEFAULT 0,   -- 0: the price never leaves the server for visitors
  UNIQUE KEY artworks_slug_uq (slug),
  KEY artworks_category_idx (category_id, sort),
  KEY artworks_series_idx (series_id, sort),
  CONSTRAINT artworks_price_chk CHECK ((price_paise IS NULL OR price_paise >= 0) AND shipping_paise >= 0),
  CONSTRAINT artworks_price_mode_chk CHECK (price_mode IN ('fixed', 'on_request', 'contact')),
  CONSTRAINT artworks_fixed_price_chk CHECK (price_mode <> 'fixed' OR price_paise IS NOT NULL),
  CONSTRAINT artworks_availability_chk CHECK (availability IN ('available', 'reserved', 'sold', 'not_for_sale')),
  CONSTRAINT artworks_status_chk CHECK (status IN ('draft', 'published', 'archived')),
  CONSTRAINT artworks_tax_chk CHECK ((hsn IS NULL OR hsn REGEXP '^[0-9]{4,8}$') AND (gst_rate IS NULL OR gst_rate IN (0, 0.25, 3, 5, 18, 40)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS orders (
  id               CHAR(36)    NOT NULL PRIMARY KEY,
  code             VARCHAR(30) NOT NULL,
  user_id          CHAR(36)    NOT NULL,
  status           VARCHAR(20) NOT NULL DEFAULT 'pending_payment',
  items            JSON        NOT NULL,
  subtotal_paise   INT         NOT NULL DEFAULT 0,
  shipping_paise   INT         NOT NULL DEFAULT 0,
  total_paise      INT         NOT NULL DEFAULT 0,
  currency         VARCHAR(3)  NOT NULL DEFAULT 'INR',
  shipping_address JSON        NOT NULL,
  tracking         JSON        NOT NULL,
  notes            TEXT        NULL,
  paid_at          DATETIME(6) NULL,
  created_at       DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at       DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY orders_code_uq (code),
  KEY orders_user_idx (user_id, created_at),
  CONSTRAINT orders_status_chk CHECK (status IN ('pending_payment', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded', 'expired')),
  CONSTRAINT orders_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------- requests (commissions etc.) --
-- Spam limits from the Postgres trigger (5 per email per hour, data under
-- 20 KB, at most 10 attachments) are checked by the backend before insert.
CREATE TABLE IF NOT EXISTS requests (
  id               CHAR(36)     NOT NULL PRIMARY KEY,
  code             VARCHAR(30)  NOT NULL,
  kind             VARCHAR(30)  NOT NULL,
  user_id          CHAR(36)     NULL,
  name             VARCHAR(200) NOT NULL,
  email            VARCHAR(255) NOT NULL,
  phone            VARCHAR(50)  NULL,
  subject          TEXT         NULL,
  data             JSON         NOT NULL,
  attachments      JSON         NOT NULL,
  status           VARCHAR(20)  NOT NULL DEFAULT 'new',
  admin_notes      TEXT         NULL,
  created_at       DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at       DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  stage            VARCHAR(20)  NULL,
  stage_changed_at DATETIME(6)  NULL,
  UNIQUE KEY requests_code_uq (code),
  KEY requests_kind_idx (kind, status, created_at),
  KEY requests_email_idx (email, created_at),
  KEY requests_user_idx (user_id),
  CONSTRAINT requests_kind_chk CHECK (kind IN ('commission', 'material', 'collaboration', 'research_submission', 'fellowship', 'enquiry', 'artwork_enquiry', 'interview', 'conservation')),
  CONSTRAINT requests_name_chk CHECK (CHAR_LENGTH(name) BETWEEN 1 AND 200),
  CONSTRAINT requests_email_chk CHECK (email REGEXP '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  CONSTRAINT requests_status_chk CHECK (status IN ('new', 'reviewing', 'quoted', 'accepted', 'in_progress', 'completed', 'declined', 'closed')),
  CONSTRAINT requests_stage_chk CHECK (stage IS NULL OR stage IN ('accepted', 'payment_requested', 'payment_review', 'payment_confirmed', 'in_progress', 'drying', 'packaging', 'out_for_delivery', 'delivered')),
  CONSTRAINT requests_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Totals (subtotal, tax, total, deposit cap) are recalculated by the backend
-- on every save, as the Postgres quotes_calc trigger did.
CREATE TABLE IF NOT EXISTS quotes (
  id                   CHAR(36)     NOT NULL PRIMARY KEY,
  number               VARCHAR(30)  NOT NULL,
  request_id           CHAR(36)     NOT NULL,
  user_id              CHAR(36)     NULL,
  title                TEXT         NULL,
  items                JSON         NOT NULL,       -- [{label, category, amount_paise, ...}]
  subtotal_paise       INT          NOT NULL DEFAULT 0,
  discount_paise       INT          NOT NULL DEFAULT 0,
  total_paise          INT          NOT NULL DEFAULT 0,
  deposit_paise        INT          NOT NULL DEFAULT 0,
  currency             VARCHAR(3)   NOT NULL DEFAULT 'INR',
  message              TEXT         NULL,
  valid_until          DATE         NULL,
  status               VARCHAR(20)  NOT NULL DEFAULT 'draft',
  sent_at              DATETIME(6)  NULL,
  accepted_at          DATETIME(6)  NULL,
  created_at           DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at           DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  payment_link         TEXT         NULL,
  bank_details         TEXT         NULL,
  payment_note         TEXT         NULL,
  payment_part         VARCHAR(10)  NULL,
  payment_requested_at DATETIME(6)  NULL,
  gst_mode             VARCHAR(10)  NOT NULL DEFAULT 'none',
  place_of_supply      VARCHAR(100) NULL,
  buyer_gstin          VARCHAR(20)  NULL,
  buyer_address        TEXT         NULL,
  tax_paise            INT          NOT NULL DEFAULT 0,
  tax                  JSON         NOT NULL,
  ship_address         TEXT         NULL,
  round_off_paise      INT          NOT NULL DEFAULT 0,
  UNIQUE KEY quotes_number_uq (number),
  KEY quotes_request_idx (request_id),
  KEY quotes_user_idx (user_id),
  CONSTRAINT quotes_amounts_chk CHECK (total_paise >= 0 AND deposit_paise >= 0 AND deposit_paise <= total_paise),
  CONSTRAINT quotes_status_chk CHECK (status IN ('draft', 'sent', 'accepted', 'deposit_paid', 'paid', 'declined', 'expired', 'cancelled')),
  CONSTRAINT quotes_payment_part_chk CHECK (payment_part IS NULL OR payment_part IN ('advance', 'balance', 'full')),
  CONSTRAINT quotes_gst_mode_chk CHECK (gst_mode IN ('none', 'exclusive')),
  CONSTRAINT quotes_request_fk FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE,
  CONSTRAINT quotes_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Receipts uploaded by the client for offline payments
CREATE TABLE IF NOT EXISTS quote_payments (
  id           CHAR(36)    NOT NULL PRIMARY KEY,
  quote_id     CHAR(36)    NOT NULL,
  user_id      CHAR(36)    NOT NULL,
  part         VARCHAR(10) NOT NULL DEFAULT 'advance',
  amount_paise INT         NOT NULL,
  reference    VARCHAR(120) NULL,
  note         TEXT        NULL,
  file         JSON        NOT NULL,               -- {path, name, size, type}
  status       VARCHAR(10) NOT NULL DEFAULT 'submitted',
  admin_note   TEXT        NULL,
  reviewed_by  CHAR(36)    NULL,
  reviewed_at  DATETIME(6) NULL,
  created_at   DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY quote_payments_quote_idx (quote_id, created_at),
  CONSTRAINT quote_payments_part_chk CHECK (part IN ('advance', 'balance', 'full')),
  CONSTRAINT quote_payments_amount_chk CHECK (amount_paise > 0),
  CONSTRAINT quote_payments_note_chk CHECK (note IS NULL OR CHAR_LENGTH(note) <= 1000),
  CONSTRAINT quote_payments_status_chk CHECK (status IN ('submitted', 'confirmed', 'rejected')),
  CONSTRAINT quote_payments_quote_fk FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE,
  CONSTRAINT quote_payments_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT quote_payments_reviewer_fk FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Progress updates posted by staff (text and photos)
CREATE TABLE IF NOT EXISTS request_updates (
  id         CHAR(36)     NOT NULL PRIMARY KEY,
  request_id CHAR(36)     NOT NULL,
  stage      VARCHAR(20)  NULL,
  title      VARCHAR(200) NULL,
  body       TEXT         NULL,
  images     JSON         NOT NULL,                -- [{path, name}] in private uploads
  created_by CHAR(36)     NULL,
  created_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY request_updates_req_idx (request_id, created_at),
  CONSTRAINT request_updates_body_chk CHECK (body IS NULL OR CHAR_LENGTH(body) <= 5000),
  CONSTRAINT request_updates_request_fk FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE CASCADE,
  CONSTRAINT request_updates_user_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------------- courses --
CREATE TABLE IF NOT EXISTS courses (
  id         CHAR(36)     NOT NULL PRIMARY KEY,
  slug       VARCHAR(255) NOT NULL,
  title      TEXT         NOT NULL,
  category   VARCHAR(255) NULL,
  summary    TEXT         NULL,
  body       MEDIUMTEXT   NULL,
  image      TEXT         NULL,
  starts_on  DATE         NULL,
  ends_on    DATE         NULL,
  schedule   TEXT         NULL,
  mode       VARCHAR(10)  NOT NULL DEFAULT 'in_person',
  location   TEXT         NULL,
  fee_paise  INT          NOT NULL DEFAULT 0,
  seats      INT          NULL,
  status     VARCHAR(10)  NOT NULL DEFAULT 'draft',
  sort       INT          NOT NULL DEFAULT 0,
  created_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY courses_slug_uq (slug),
  CONSTRAINT courses_mode_chk CHECK (mode IN ('online', 'in_person', 'hybrid')),
  CONSTRAINT courses_fee_chk CHECK (fee_paise >= 0 AND (seats IS NULL OR seats > 0)),
  CONSTRAINT courses_status_chk CHECK (status IN ('draft', 'published', 'closed', 'archived'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One active registration per person per course (interest, pending_payment,
-- confirmed or waitlist). Postgres used a partial unique index; MySQL and
-- MariaDB have no portable equivalent, so the backend locks the course row
-- (SELECT ... FOR UPDATE) and checks for an active registration before it
-- inserts one, the same way bookings are protected from double booking.
CREATE TABLE IF NOT EXISTS course_registrations (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  code            VARCHAR(30)  NOT NULL,
  course_id       CHAR(36)     NOT NULL,
  user_id         CHAR(36)     NOT NULL,
  name            TEXT         NOT NULL,
  email           VARCHAR(255) NOT NULL,
  phone           VARCHAR(50)  NULL,
  status          VARCHAR(20)  NOT NULL DEFAULT 'interest',
  amount_paise    INT          NOT NULL DEFAULT 0,
  hold_expires_at DATETIME(6)  NULL,
  created_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY course_registrations_code_uq (code),
  KEY course_registrations_course_user_idx (course_id, user_id, status),
  KEY course_registrations_user_idx (user_id),
  CONSTRAINT course_registrations_status_chk CHECK (status IN ('interest', 'pending_payment', 'confirmed', 'waitlist', 'cancelled', 'expired')),
  CONSTRAINT course_registrations_course_fk FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
  CONSTRAINT course_registrations_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -------------------------------------------------- payments & invoices --
CREATE TABLE IF NOT EXISTS payments (
  id                  CHAR(36)     NOT NULL PRIMARY KEY,
  user_id             CHAR(36)     NULL,
  purpose             VARCHAR(10)  NOT NULL,
  ref_id              CHAR(36)     NOT NULL,
  part                VARCHAR(10)  NULL,          -- 'deposit' | 'balance' for quotations
  amount_paise        INT          NOT NULL,
  currency            VARCHAR(3)   NOT NULL DEFAULT 'INR',
  razorpay_order_id   VARCHAR(64)  NULL,
  razorpay_payment_id VARCHAR(64)  NULL,
  status              VARCHAR(20)  NOT NULL DEFAULT 'created',
  method              VARCHAR(30)  NULL,
  raw                 JSON         NULL,
  created_at          DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  paid_at             DATETIME(6)  NULL,
  UNIQUE KEY payments_rzp_order_uq (razorpay_order_id),
  UNIQUE KEY payments_rzp_payment_uq (razorpay_payment_id),
  KEY payments_ref_idx (purpose, ref_id),
  KEY payments_user_idx (user_id),
  CONSTRAINT payments_purpose_chk CHECK (purpose IN ('booking', 'order', 'quote', 'course')),
  CONSTRAINT payments_amount_chk CHECK (amount_paise > 0),
  CONSTRAINT payments_status_chk CHECK (status IN ('created', 'paid', 'failed', 'refund_pending', 'refunded')),
  CONSTRAINT payments_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoices (
  id          CHAR(36)    NOT NULL PRIMARY KEY,
  number      VARCHAR(40) NOT NULL,                -- CRDC/<FY>/<00001> from counters 'invoice'
  user_id     CHAR(36)    NULL,
  payment_id  CHAR(36)    NULL,
  purpose     VARCHAR(10) NOT NULL,
  ref_id      CHAR(36)    NULL,
  billed_to   JSON        NOT NULL,
  items       JSON        NOT NULL,
  total_paise INT         NOT NULL,
  currency    VARCHAR(3)  NOT NULL DEFAULT 'INR',
  issued_at   DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  tax         JSON        NOT NULL,
  UNIQUE KEY invoices_number_uq (number),
  UNIQUE KEY invoices_payment_uq (payment_id),
  KEY invoices_user_idx (user_id),
  CONSTRAINT invoices_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT invoices_payment_fk FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------- notifications & misc --
CREATE TABLE IF NOT EXISTS notifications (
  id         CHAR(36)    NOT NULL PRIMARY KEY,
  user_id    CHAR(36)    NOT NULL,
  title      TEXT        NOT NULL,
  body       TEXT        NULL,
  link       TEXT        NULL,
  read_at    DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY notifications_user_idx (user_id, created_at),
  CONSTRAINT notifications_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  email           VARCHAR(255) NOT NULL,
  name            TEXT         NULL,
  source          VARCHAR(100) NULL,
  created_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  unsubscribed_at DATETIME(6)  NULL,
  UNIQUE KEY newsletter_email_uq (email),
  CONSTRAINT newsletter_email_chk CHECK (email REGEXP '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS page_views (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  path       TEXT            NOT NULL,
  referrer   TEXT            NULL,
  visitor    VARCHAR(100)    NULL,
  created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY page_views_time_idx (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_log (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor      CHAR(36)        NULL,
  action     VARCHAR(100)    NOT NULL,
  entity     VARCHAR(100)    NULL,
  entity_id  VARCHAR(100)    NULL,
  detail     JSON            NULL,
  actor_name  VARCHAR(200)   NULL,
  actor_email VARCHAR(320)   NULL,
  actor_type  VARCHAR(20)    NULL,
  section     VARCHAR(40)    NULL,
  old_value   JSON           NULL,
  new_value   JSON           NULL,
  status      VARCHAR(30)    NULL,
  outcome     VARCHAR(10)    NOT NULL DEFAULT 'ok',
  ip          VARCHAR(64)    NULL,
  created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY audit_log_time_idx (created_at),
  KEY audit_log_actor_idx (actor, created_at),
  KEY audit_log_section_idx (section, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
