-- FILE #969 · Tax treatments, billing documents and bill templates (addendum phase D) · see docs/FILE-MAP.md
-- Run by api/setup.php (safe to run again). Adds 4 tables: tax_treatments, document_types, bill_documents, bill_templates.
-- None of them is reachable through the data API (/rest/v1): everything goes through functions/v1/bills,
-- functions/v1/billdocs and functions/v1/billtemplates, which check permissions on the server.

-- How a bill line is treated for GST. Every line of every bill has one. The keys of the built-in rows are fixed
-- (the code relies on them); their labels and printed wording can be changed, and the administrator can add more
-- on verified advice (for example a reverse-charge case).
CREATE TABLE IF NOT EXISTS tax_treatments (
  `key`        VARCHAR(24)  NOT NULL PRIMARY KEY,
  label        VARCHAR(80)  NOT NULL,
  charges_gst  TINYINT(1)   NOT NULL DEFAULT 0,       -- 1: GST is charged at the line's rate
  code_rule    VARCHAR(10)  NOT NULL DEFAULT 'optional', -- required | optional | none (HSN / SAC code on the line)
  note         VARCHAR(300) NULL,                     -- printed on the bill for lines with this treatment
  help         VARCHAR(500) NULL,                     -- shown to staff when they choose it
  builtin      TINYINT(1)   NOT NULL DEFAULT 0,
  active       TINYINT(1)   NOT NULL DEFAULT 1,
  sort         INT          NOT NULL DEFAULT 0,
  updated_by   CHAR(36)     NULL,
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT tax_treatments_key_chk CHECK (`key` REGEXP '^[a-z][a-z0-9_]{1,23}$'),
  CONSTRAINT tax_treatments_code_chk CHECK (code_rule IN ('required', 'optional', 'none'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kinds of document that can be kept with a bill (PAN card, GST certificate, purchase order, work order…).
-- Managed by the administrator. is_sensitive = identity numbers: masked everywhere unless revealed (logged).
CREATE TABLE IF NOT EXISTS document_types (
  id             CHAR(36)     NOT NULL PRIMARY KEY,
  name           VARCHAR(80)  NOT NULL,
  reference      VARCHAR(10)  NOT NULL DEFAULT 'optional',  -- none | optional | required (document ID / number)
  is_sensitive   TINYINT(1)   NOT NULL DEFAULT 0,
  allow_on_bill  TINYINT(1)   NOT NULL DEFAULT 0,          -- its reference may be printed on a bill (masked when sensitive)
  retention_days INT          NULL,                        -- delete the file this many days after upload (NULL = keep)
  active         TINYINT(1)   NOT NULL DEFAULT 1,
  sort           INT          NOT NULL DEFAULT 0,
  updated_by     CHAR(36)     NULL,
  created_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY document_types_name_uq (name),
  CONSTRAINT document_types_ref_chk CHECK (reference IN ('none', 'optional', 'required')),
  CONSTRAINT document_types_ret_chk CHECK (retention_days IS NULL OR retention_days BETWEEN 1 AND 3650)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A document kept with a bill. The file is encrypted on the server (AES-256-GCM) and the reference number is
-- stored encrypted too, with only its last 4 characters in clear for the masked display.
CREATE TABLE IF NOT EXISTS bill_documents (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  bill_id         CHAR(36)     NOT NULL,
  type_id         CHAR(36)     NOT NULL,
  reference_enc   TEXT         NULL,
  reference_tail  VARCHAR(4)   NULL,
  file            JSON         NULL,                -- {path, name, size, type} of the encrypted file
  extracted       JSON         NULL,                -- details read from the document and confirmed by a person
  reviewed_by     CHAR(36)     NULL,
  reviewed_at     DATETIME(6)  NULL,
  show_on_bill    TINYINT(1)   NOT NULL DEFAULT 0,
  delete_after    DATE         NULL,
  file_deleted_at DATETIME(6)  NULL,
  created_by      CHAR(36)     NULL,
  updated_by      CHAR(36)     NULL,
  created_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY bill_documents_bill_idx (bill_id),
  KEY bill_documents_delete_idx (delete_after),
  CONSTRAINT bill_documents_bill_fk FOREIGN KEY (bill_id) REFERENCES bills(id) ON DELETE CASCADE,
  CONSTRAINT bill_documents_type_fk FOREIGN KEY (type_id) REFERENCES document_types(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bill layouts made in the bill designer: positioned elements on an A4 page. One may be the default.
CREATE TABLE IF NOT EXISTS bill_templates (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  name        VARCHAR(80)  NOT NULL,
  layout      JSON         NOT NULL,              -- {elements: [{key, x, y, w, h, size, align, bold, font, text, hidden}]}
  is_default  TINYINT(1)   NOT NULL DEFAULT 0,
  created_by  CHAR(36)     NULL,
  updated_by  CHAR(36)     NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO tax_treatments (`key`, label, charges_gst, code_rule, note, help, builtin, sort) VALUES
  ('taxable', 'GST applicable', 1, 'required', NULL, 'GST is charged at the approved rate for the HSN / SAC code.', 1, 1),
  ('nil_rated', 'Nil-rated (0% GST)', 0, 'required', 'Nil-rated supply', 'Goods or services with a GST rate of 0%. Needs the HSN / SAC code.', 1, 2),
  ('exempt', 'Exempt', 0, 'required', 'Exempt supply', 'Exempt from GST by notification. Use only when your accountant confirms the exemption for this item.', 1, 3),
  ('non_gst', 'Non-GST supply', 0, 'optional', 'Non-GST supply', 'Outside the GST law altogether (a short list of goods). Not the same as exempt.', 1, 4),
  ('out_of_scope', 'Not a supply (out of scope)', 0, 'none', 'Not a supply under GST', 'Not a supply at all, e.g. a reimbursement as a pure agent. Only on verified advice.', 1, 5),
  ('unregistered', 'Supplier not registered', 0, 'optional', 'CRDC is not registered under GST. No GST is charged.', 'Used on every line while CRDC has no GSTIN.', 1, 6);

-- Saved customers for bills: filled from a bill (or from their GST certificate / PAN, checked by a person),
-- then picked on the next bill so the details fill in. Staff with billing.create manage them.
-- A customer can also keep their own billing details from their account (user_id set, source 'customer'):
-- staff see and use those, but only the customer changes them. GSTIN is unique among staff entries (checked in Bills.php).
CREATE TABLE IF NOT EXISTS bill_customers (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  name         VARCHAR(200) NOT NULL,
  email        VARCHAR(255) NULL,
  phone        VARCHAR(40)  NULL,
  state        VARCHAR(60)  NULL,
  address      VARCHAR(1000) NULL,
  gstin        CHAR(15)     NULL,
  pan          CHAR(10)     NULL,                 -- for a customer without a GSTIN (a GSTIN already contains the PAN)
  ship_to      JSON         NULL,                 -- {name, state, address} when goods go elsewhere
  user_id      CHAR(36)     NULL,                 -- the customer's own account, when they keep these details themselves
  source       VARCHAR(10)  NOT NULL DEFAULT 'staff',   -- staff | customer
  checked_at   DATETIME(6)  NULL,                 -- the customer ticked that they checked the details against their document
  last_used_at DATETIME(6)  NULL,
  created_by   CHAR(36)     NULL,
  updated_by   CHAR(36)     NULL,
  created_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY bill_customers_user_uq (user_id),
  KEY bill_customers_gstin_idx (gstin),
  KEY bill_customers_name_idx (name),
  KEY bill_customers_email_idx (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
