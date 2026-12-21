-- FILE #973 · Accounts & GST returns: expenses and purchase bills, GST portal purchase data (GSTR-2B), income-tax records, return status · see docs/FILE-MAP.md
-- Run by api/setup.php (safe to run again). Adds 4 tables: expenses, portal_purchases, finance_records, gst_returns.
-- None of them is served by the data API: every read and write goes through functions/v1/finance (api/lib/Finance.php).
-- Amounts are in paise. Supporting documents are encrypted files outside public_html; only their names are listed here.

-- A purchase bill or an expense CRDC paid. Input tax credit (ITC) is never assumed from the GST on the bill:
-- it stays 'review' until an authorised person marks it eligible or not eligible.
CREATE TABLE IF NOT EXISTS expenses (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  kind            VARCHAR(10)  NOT NULL DEFAULT 'expense',     -- expense | capital (equipment etc., not a running expense)
  bill_date       DATE         NOT NULL,                       -- the supplier's invoice date (or the date paid, for a receipt)
  supplier_name   VARCHAR(200) NOT NULL,
  supplier_gstin  VARCHAR(15)  NULL,
  supplier_state  VARCHAR(60)  NULL,
  invoice_no      VARCHAR(40)  NULL,
  category        VARCHAR(60)  NOT NULL,
  description     VARCHAR(1000) NULL,
  hsn             VARCHAR(8)   NULL,
  gst_rate        DECIMAL(5,2) NULL,
  taxable_paise   BIGINT       NOT NULL DEFAULT 0,             -- before GST
  cgst_paise      BIGINT       NOT NULL DEFAULT 0,
  sgst_paise      BIGINT       NOT NULL DEFAULT 0,
  igst_paise      BIGINT       NOT NULL DEFAULT 0,
  cess_paise      BIGINT       NOT NULL DEFAULT 0,
  total_paise     BIGINT       NOT NULL DEFAULT 0,             -- what the bill asks for
  reverse_charge  TINYINT(1)   NOT NULL DEFAULT 0,
  payment_status  VARCHAR(10)  NOT NULL DEFAULT 'unpaid',      -- unpaid | part | paid
  payment_method  VARCHAR(20)  NULL,                           -- cash | upi | bank | card | cheque | other
  paid_on         DATE         NULL,
  itc_status      VARCHAR(12)  NOT NULL DEFAULT 'review',      -- none (no GST on the bill) | review | eligible | ineligible
  itc_note        VARCHAR(500) NULL,
  itc_by          CHAR(36)     NULL,
  itc_at          DATETIME(6)  NULL,
  match_status    VARCHAR(12)  NOT NULL DEFAULT 'unchecked',   -- unchecked | matched | differs | not_in_2b | no_gstin
  portal_id       CHAR(36)     NULL,                           -- the GSTR-2B line it matched
  source          VARCHAR(10)  NOT NULL DEFAULT 'manual',      -- manual | import (CSV) | portal (made from a GSTR-2B line)
  files           JSON         NOT NULL,                       -- [{path, name, size, type, sha256}] encrypted
  notes           VARCHAR(1000) NULL,
  created_by      CHAR(36)     NULL,
  updated_by      CHAR(36)     NULL,
  created_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY expenses_date_idx (bill_date),
  KEY expenses_supplier_idx (supplier_gstin, invoice_no),
  KEY expenses_itc_idx (itc_status),
  CONSTRAINT expenses_kind_chk CHECK (kind IN ('expense', 'capital')),
  CONSTRAINT expenses_pay_chk CHECK (payment_status IN ('unpaid', 'part', 'paid')),
  CONSTRAINT expenses_itc_chk CHECK (itc_status IN ('none', 'review', 'eligible', 'ineligible')),
  CONSTRAINT expenses_match_chk CHECK (match_status IN ('unchecked', 'matched', 'differs', 'not_in_2b', 'no_gstin')),
  CONSTRAINT expenses_amounts_chk CHECK (taxable_paise >= 0 AND cgst_paise >= 0 AND sgst_paise >= 0 AND igst_paise >= 0 AND cess_paise >= 0 AND total_paise >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Purchase documents as the GST portal reports them (GSTR-2B JSON downloaded by CRDC and uploaded here).
-- Read only: they are matched against expenses, never changed.
CREATE TABLE IF NOT EXISTS portal_purchases (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  period          CHAR(6)      NOT NULL,                       -- MMYYYY, as the portal names it
  section         VARCHAR(8)   NOT NULL,                       -- b2b | cdnr
  doc_type        VARCHAR(4)   NOT NULL DEFAULT 'INV',         -- INV | C (credit note) | D (debit note)
  supplier_gstin  VARCHAR(15)  NOT NULL,
  supplier_name   VARCHAR(200) NULL,
  doc_no          VARCHAR(40)  NOT NULL,
  doc_date        DATE         NULL,
  pos             VARCHAR(2)   NULL,
  reverse_charge  TINYINT(1)   NOT NULL DEFAULT 0,
  taxable_paise   BIGINT       NOT NULL DEFAULT 0,
  cgst_paise      BIGINT       NOT NULL DEFAULT 0,
  sgst_paise      BIGINT       NOT NULL DEFAULT 0,
  igst_paise      BIGINT       NOT NULL DEFAULT 0,
  cess_paise      BIGINT       NOT NULL DEFAULT 0,
  total_paise     BIGINT       NOT NULL DEFAULT 0,
  itc_available   VARCHAR(3)   NULL,                           -- Y | N | T, as reported by the portal
  reason          VARCHAR(200) NULL,
  expense_id      CHAR(36)     NULL,
  import_ref      VARCHAR(60)  NULL,                           -- file name and time of the upload
  created_by      CHAR(36)     NULL,
  created_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY portal_purchases_doc_uq (period, supplier_gstin, doc_type, doc_no),
  KEY portal_purchases_expense_idx (expense_id),
  CONSTRAINT portal_purchases_section_chk CHECK (section IN ('b2b', 'cdnr'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The income-tax area for the accountant: assets, liabilities (loans, dues), other income and supporting
-- documents (bank statements, Form 26AS, TDS certificates…). Nothing here is a return or an assessment.
CREATE TABLE IF NOT EXISTS finance_records (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  kind            VARCHAR(10)  NOT NULL,                       -- asset | liability | income | document
  fy              VARCHAR(5)   NOT NULL,                       -- financial year, e.g. 26-27
  record_date     DATE         NOT NULL,
  title           VARCHAR(200) NOT NULL,
  amount_paise    BIGINT       NULL,
  notes           VARCHAR(2000) NULL,
  files           JSON         NOT NULL,
  created_by      CHAR(36)     NULL,
  updated_by      CHAR(36)     NULL,
  created_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY finance_records_fy_idx (fy, kind),
  CONSTRAINT finance_records_kind_chk CHECK (kind IN ('asset', 'liability', 'income', 'document'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Where each return stands. 'filed' is set by the administrator, with the ARN the portal gave, after filing on
-- the portal: this website never files anything itself.
CREATE TABLE IF NOT EXISTS gst_returns (
  id              CHAR(36)     NOT NULL PRIMARY KEY,
  form            VARCHAR(10)  NOT NULL,                       -- GSTR-1 | GSTR-3B
  period          CHAR(6)      NOT NULL,                       -- MMYYYY
  status          VARCHAR(12)  NOT NULL DEFAULT 'prepared',    -- prepared | exported | filed
  arn             VARCHAR(30)  NULL,
  filed_on        DATE         NULL,
  note            VARCHAR(500) NULL,
  exported_at     DATETIME(6)  NULL,
  exported_by     CHAR(36)     NULL,
  filed_by        CHAR(36)     NULL,
  updated_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY gst_returns_uq (form, period),
  CONSTRAINT gst_returns_form_chk CHECK (form IN ('GSTR-1', 'GSTR-3B')),
  CONSTRAINT gst_returns_status_chk CHECK (status IN ('prepared', 'exported', 'filed'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
