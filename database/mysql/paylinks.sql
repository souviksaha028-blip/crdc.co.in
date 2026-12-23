-- FILE #944 · Payment links made by CRDC staff, and the log of every email sent · see docs/FILE-MAP.md
-- Run by api/setup.php (safe to run again). Adds 3 tables: payment_links, email_log, notice_copies.

-- A private payment link for a quotation, commission, custom material order or any other
-- service. The client opens /pay/#t=<token>; the payment goes through Razorpay Checkout
-- and counts only once it is verified on the server (signature + fetch, or the webhook).
CREATE TABLE IF NOT EXISTS payment_links (
  id             CHAR(36)     NOT NULL PRIMARY KEY,
  code           VARCHAR(20)  NOT NULL,                  -- CRDC-L-26-…
  kind           VARCHAR(12)  NOT NULL DEFAULT 'other',  -- consultancy | teaching | commission | material | quote | other
  quote_id       CHAR(36)     NULL,                      -- a quotation's advance, balance or full payment
  part           VARCHAR(10)  NULL,                      -- deposit | balance | full (quotations)
  user_id        CHAR(36)     NULL,                      -- the client's CRDC account, when the email has one
  customer_name  VARCHAR(200) NOT NULL,
  customer_email VARCHAR(255) NOT NULL,
  customer_phone VARCHAR(50)  NULL,
  title          VARCHAR(300) NOT NULL,
  description    TEXT         NULL,
  amount_paise   INT          NOT NULL,
  currency       VARCHAR(3)   NOT NULL DEFAULT 'INR',
  token_hash     CHAR(64)     NOT NULL,
  token_enc      TEXT         NOT NULL,
  status         VARCHAR(12)  NOT NULL DEFAULT 'pending', -- pending | paid | expired | cancelled
  approval       VARCHAR(12)  NULL,                       -- after payment: awaiting | approved | rejected
  approval_note  TEXT         NULL,
  expires_at     DATETIME(6)  NULL,
  sent_at        DATETIME(6)  NULL,
  viewed_at      DATETIME(6)  NULL,
  paid_at        DATETIME(6)  NULL,
  cancelled_at   DATETIME(6)  NULL,
  decided_at     DATETIME(6)  NULL,
  decided_by     CHAR(36)     NULL,
  order_id       VARCHAR(64)  NULL,                       -- the latest Razorpay order opened for it
  payment_id     CHAR(36)     NULL,                       -- payments.id once paid
  created_by     CHAR(36)     NULL,
  created_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY payment_links_code_uq (code),
  UNIQUE KEY payment_links_token_uq (token_hash),
  KEY payment_links_status_idx (status, created_at),
  KEY payment_links_order_idx (order_id),
  KEY payment_links_quote_idx (quote_id),
  CONSTRAINT payment_links_status_chk CHECK (status IN ('pending', 'paid', 'expired', 'cancelled')),
  CONSTRAINT payment_links_approval_chk CHECK (approval IS NULL OR approval IN ('awaiting', 'approved', 'rejected')),
  CONSTRAINT payment_links_kind_chk CHECK (kind IN ('consultancy', 'teaching', 'commission', 'material', 'quote', 'other')),
  CONSTRAINT payment_links_amount_chk CHECK (amount_paise > 0),
  CONSTRAINT payment_links_quote_fk FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE SET NULL,
  CONSTRAINT payment_links_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every email the website sends, with whether it went out. Bodies are not kept
-- (they can hold sign-in links); one-time codes in subjects are masked.
CREATE TABLE IF NOT EXISTS email_log (
  id         BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  recipient  VARCHAR(255) NOT NULL,
  subject    VARCHAR(300) NOT NULL,
  event      VARCHAR(60)  NULL,
  entity     VARCHAR(40)  NULL,
  entity_id  VARCHAR(64)  NULL,
  driver     VARCHAR(10)  NULL,
  status     VARCHAR(10)  NOT NULL,                      -- sent | failed | skipped
  error      TEXT         NULL,
  attachments INT         NOT NULL DEFAULT 0,
  KEY email_log_time_idx (created_at),
  KEY email_log_status_idx (status, created_at),
  KEY email_log_entity_idx (entity, entity_id),
  CONSTRAINT email_log_status_chk CHECK (status IN ('sent', 'failed', 'skipped'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A second address an administrator chose for approval emails (admin/emails.html). Private: never read through the data API.
CREATE TABLE IF NOT EXISTS notice_copies (
  user_id    CHAR(36)     NOT NULL PRIMARY KEY,
  email      VARCHAR(255) NOT NULL,
  updated_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT notice_copies_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
