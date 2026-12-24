-- FILE #935 · GST & Invoice: HSN/SAC code table, code imports and manual bills (GST tax invoices and non-GST bills) · see docs/FILE-MAP.md
-- None of these tables is reachable through the data API (/rest/v1): everything goes through
-- functions/v1/bills (api/lib/Bills.php), which checks permissions, recalculates every total on the
-- server and refuses any change to a bill once it is issued.
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS tax_codes (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  code        VARCHAR(8)   NOT NULL,                  -- 4-8 digits; SAC codes start with 99
  kind        VARCHAR(4)   NOT NULL,                  -- hsn (goods) or sac (services)
  description VARCHAR(500) NOT NULL,
  rate        DECIMAL(5,2) NULL,                      -- suggested GST %, NULL = choose on each bill
  note        VARCHAR(300) NULL,
  source      VARCHAR(200) NOT NULL,                  -- where the row came from (list, CSV file, typed by hand)
  verified_on DATE         NULL,                      -- when someone confirmed the rate (NULL = not yet confirmed)
  active      TINYINT(1)   NOT NULL DEFAULT 1,
  updated_by  CHAR(36)     NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY tax_codes_code_idx (code),
  CONSTRAINT tax_codes_code_chk CHECK (code REGEXP '^[0-9]{4,8}$'),
  CONSTRAINT tax_codes_kind_chk CHECK (kind IN ('hsn', 'sac')),
  CONSTRAINT tax_codes_rate_chk CHECK (rate IS NULL OR rate IN (0, 0.25, 3, 5, 18, 40))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tax_code_imports (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  file_name   VARCHAR(255) NULL,
  source      VARCHAR(200) NOT NULL,
  verified_on DATE         NULL,
  added       INT          NOT NULL DEFAULT 0,
  updated     INT          NOT NULL DEFAULT 0,
  unchanged   INT          NOT NULL DEFAULT 0,
  skipped     INT          NOT NULL DEFAULT 0,
  imported_by CHAR(36)     NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT tax_code_imports_user_fk FOREIGN KEY (imported_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per bill. Line items are kept with the bill (JSON) so an issued bill is one frozen record.
CREATE TABLE IF NOT EXISTS bills (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  number          VARCHAR(16)  NULL,                  -- given when issued: TI/26-27/00001 (GST) or BL/26-27/00001 (non-GST)
  kind            VARCHAR(8)   NOT NULL,              -- gst or non_gst, chosen first and never changed
  status          VARCHAR(10)  NOT NULL DEFAULT 'draft',   -- draft, issued, cancelled
  bill_date       DATE         NOT NULL,
  due_date        DATE         NULL,
  customer        JSON         NOT NULL,              -- {name, email, phone, address, state, gstin, pan}
  ship_to         JSON         NULL,                  -- {name, address, state} or NULL = same as customer
  place_of_supply VARCHAR(60)  NULL,                  -- a state name; decides CGST + SGST or IGST
  price_mode      VARCHAR(10)  NOT NULL DEFAULT 'exclusive',  -- exclusive (GST added) or inclusive (prices include GST)
  items           JSON         NOT NULL,              -- [{label, details, hsn, qty, unit, rate_paise, gst_rate, amount_paise}]
  discount_paise  INT          NOT NULL DEFAULT 0,
  taxable_paise   INT          NOT NULL DEFAULT 0,
  cgst_paise      INT          NOT NULL DEFAULT 0,
  sgst_paise      INT          NOT NULL DEFAULT 0,
  igst_paise      INT          NOT NULL DEFAULT 0,
  tax_paise       INT          NOT NULL DEFAULT 0,
  round_off_paise INT          NOT NULL DEFAULT 0,
  total_paise     INT          NOT NULL DEFAULT 0,
  notes           TEXT         NULL,
  supplier        JSON         NULL,                  -- CRDC's bill details, frozen when issued
  user_id         CHAR(36)     NULL,                  -- the customer's CRDC account, when the email matches one
  created_by      CHAR(36)     NULL,
  updated_by      CHAR(36)     NULL,
  issued_by       CHAR(36)     NULL,
  issued_at       DATETIME(6)  NULL,
  cancelled_by    CHAR(36)     NULL,
  cancelled_at    DATETIME(6)  NULL,
  cancel_reason   VARCHAR(500) NULL,
  created_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY bills_number_uq (number),
  KEY bills_status_idx (status, bill_date),
  KEY bills_user_idx (user_id),
  CONSTRAINT bills_kind_chk CHECK (kind IN ('gst', 'non_gst')),
  CONSTRAINT bills_status_chk CHECK (status IN ('draft', 'issued', 'cancelled')),
  CONSTRAINT bills_mode_chk CHECK (price_mode IN ('exclusive', 'inclusive')),
  CONSTRAINT bills_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
