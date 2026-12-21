-- FILE #925 · Face ID / fingerprint sign-in (passkeys): tables, safe to run again · see docs/FILE-MAP.md
-- Only public keys are stored. Never exposed through /api/rest (no policy = no access).
CREATE TABLE IF NOT EXISTS passkeys (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  user_id       CHAR(36)     NOT NULL,
  credential_id VARCHAR(255) NOT NULL,
  public_key    TEXT         NOT NULL,
  alg           SMALLINT     NOT NULL,
  sign_count    BIGINT       NOT NULL DEFAULT 0,
  name          VARCHAR(60)  NOT NULL DEFAULT 'Passkey',
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  last_used_at  DATETIME(6)  NULL,
  UNIQUE KEY passkeys_credential_uq (credential_id),
  KEY passkeys_user_idx (user_id),
  CONSTRAINT passkeys_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS passkey_challenges (
  id             CHAR(36)    NOT NULL PRIMARY KEY,
  challenge_hash CHAR(64)    NOT NULL,
  user_id        CHAR(36)    NULL,
  kind           VARCHAR(10) NOT NULL,
  expires_at     DATETIME(6) NOT NULL,
  used_at        DATETIME(6) NULL,
  UNIQUE KEY passkey_challenges_uq (challenge_hash),
  KEY passkey_challenges_exp_idx (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
