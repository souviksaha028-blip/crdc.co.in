-- FILE #937 · AI Image Assistant: one row for every request sent to the image AI service (usage log and monthly limit) · see docs/FILE-MAP.md
-- Not reachable through the data API (/rest/v1): only functions/v1/ai (api/lib/Ai.php) writes and reads it.
-- The API key itself is never stored here: it lives in the server settings file outside public_html.
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS ai_jobs (
  id            CHAR(36)      NOT NULL PRIMARY KEY,
  user_id       CHAR(36)      NOT NULL,                 -- who asked
  kind          VARCHAR(20)   NOT NULL DEFAULT 'image_edit',
  provider      VARCHAR(20)   NOT NULL,                 -- openai
  model         VARCHAR(60)   NOT NULL,
  prompt        TEXT          NOT NULL,
  masked        TINYINT(1)    NOT NULL DEFAULT 0,       -- only a selected area was to be changed
  status        VARCHAR(12)   NOT NULL,                 -- ok, error, discarded, applied
  error         VARCHAR(500)  NULL,
  result_id     CHAR(36)      NULL,                     -- media_assets row of the generated picture
  width         INT           NULL,
  height        INT           NULL,
  seconds       DECIMAL(6,1)  NULL,
  created_at    DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at    DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY ai_jobs_month_idx (created_at, status),
  KEY ai_jobs_user_idx (user_id, created_at),
  CONSTRAINT ai_jobs_status_chk CHECK (status IN ('ok', 'error', 'discarded', 'applied'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
