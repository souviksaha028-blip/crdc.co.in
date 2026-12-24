-- FILE #930 · Student Community: student profiles, guardian consent, studio work and its history · see docs/FILE-MAP.md
-- A student is an ordinary CRDC account (profiles.role stays 'customer') with a student_profiles row.
-- None of these tables is reachable through the data API (/rest/v1): everything goes through
-- functions/v1/students (api/lib/Students.php), which checks age, consent, mode and status every time.
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS student_profiles (
  user_id           CHAR(36)     NOT NULL PRIMARY KEY,
  kind              VARCHAR(10)  NOT NULL DEFAULT 'student',    -- student | artist (artist collaborators use the same studio)
  slug              VARCHAR(140) NOT NULL,
  display_name      VARCHAR(120) NOT NULL,
  birth_date        DATE         NULL,                 -- private: only the age rule uses it; artists are not asked
  institution       VARCHAR(200) NULL,
  programme         VARCHAR(200) NULL,                 -- course or class
  city              VARCHAR(120) NULL,
  country           VARCHAR(80)  NULL,
  bio               TEXT         NULL,
  photo             VARCHAR(1000) NULL,
  disciplines       JSON         NOT NULL,             -- ["Painting", "Material research"]
  links             JSON         NOT NULL,             -- [{label, url}]
  show_institution  TINYINT(1)   NOT NULL DEFAULT 1,   -- minors: 0 until they or the administrator change it
  show_city         TINYINT(1)   NOT NULL DEFAULT 1,
  status            VARCHAR(20)  NOT NULL DEFAULT 'active',     -- pending_guardian, active, suspended
  publish_mode      VARCHAR(20)  NOT NULL DEFAULT 'approval',   -- approval, restricted (direct: no longer used)
  guardian_name     VARCHAR(120) NULL,
  guardian_email    VARCHAR(255) NULL,
  terms_version     VARCHAR(20)  NOT NULL,
  terms_accepted_at DATETIME(6)  NOT NULL,
  email_verified_at DATETIME(6)  NOT NULL,
  suspended_reason  VARCHAR(500) NULL,
  suspended_at      DATETIME(6)  NULL,
  created_at        DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at        DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY student_profiles_slug_uq (slug),
  KEY student_profiles_status_idx (status),
  CONSTRAINT student_profiles_status_chk CHECK (status IN ('pending_guardian', 'active', 'suspended')),
  CONSTRAINT student_profiles_mode_chk CHECK (publish_mode IN ('approval', 'direct', 'restricted')),
  CONSTRAINT student_profiles_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Email check before enrolment, and the parent's or guardian's answer for students aged 13 to 17.
CREATE TABLE IF NOT EXISTS student_codes (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  user_id     CHAR(36)     NOT NULL,
  purpose     VARCHAR(20)  NOT NULL,                 -- email (6-digit code to the student) or guardian (link to the guardian)
  code_hash   CHAR(64)     NOT NULL,                 -- SHA-256; the code or link itself is never stored
  email       VARCHAR(255) NOT NULL,
  status      VARCHAR(20)  NOT NULL DEFAULT 'pending',   -- pending, used, approved, declined, replaced
  attempts    INT          NOT NULL DEFAULT 0,
  expires_at  DATETIME(6)  NOT NULL,
  decided_at  DATETIME(6)  NULL,
  decided_ip  VARCHAR(64)  NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY student_codes_hash_uq (code_hash),
  KEY student_codes_user_idx (user_id, purpose, status),
  CONSTRAINT student_codes_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Work in MY STUDIO. The student owns it; CRDC shows it under the licence accepted at enrolment.
CREATE TABLE IF NOT EXISTS student_posts (
  id             CHAR(36)     NOT NULL PRIMARY KEY,
  no             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,   -- shown as CRDC-POST-00001
  student_id     CHAR(36)     NOT NULL,
  slug           VARCHAR(160) NOT NULL,
  title          VARCHAR(200) NOT NULL,
  kind           VARCHAR(20)  NOT NULL DEFAULT 'artwork',   -- artwork, project, research, writing, process
  discipline     VARCHAR(120) NULL,
  summary        VARCHAR(500) NULL,
  body           MEDIUMTEXT   NULL,
  cover          VARCHAR(1000) NULL,
  media          JSON         NOT NULL,                     -- [{src, caption}]
  tags           JSON         NOT NULL,
  year           SMALLINT     NULL,
  medium         VARCHAR(200) NULL,
  materials      VARCHAR(1000) NULL,
  concept        TEXT         NULL,                         -- concept or process
  project        VARCHAR(500) NULL,
  files          JSON         NULL,                         -- [{src, name, caption, kind: video | pdf, size}]
  status         VARCHAR(20)  NOT NULL DEFAULT 'draft',
  admin_feedback VARCHAR(1000) NULL,
  submitted_at   DATETIME(6)  NULL,
  published_at   DATETIME(6)  NULL,
  approved_at    DATETIME(6)  NULL,
  approval       VARCHAR(30)  NULL,                         -- ID of the approval: CRDC-APV-00001
  moderated_by   CHAR(36)     NULL,
  created_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY student_posts_slug_uq (slug),
  KEY student_posts_student_idx (student_id, status),
  KEY student_posts_status_idx (status, published_at),
  CONSTRAINT student_posts_status_chk CHECK (status IN ('draft', 'submitted', 'changes_requested', 'rejected', 'approved', 'published', 'held', 'hidden', 'archived')),
  CONSTRAINT student_posts_student_fk FOREIGN KEY (student_id) REFERENCES student_profiles(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every save, submission and moderation step keeps a copy, so the student and CRDC can see the history.
CREATE TABLE IF NOT EXISTS student_post_history (
  id         CHAR(36)    NOT NULL PRIMARY KEY,
  no         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,   -- the ID of a submission, decision or comment
  post_id    CHAR(36)    NOT NULL,
  action     VARCHAR(30) NOT NULL,
  status     VARCHAR(20) NOT NULL,
  data       JSON        NOT NULL,
  note       VARCHAR(1000) NULL,
  actor_id   CHAR(36)    NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY student_post_history_post_idx (post_id, created_at),
  CONSTRAINT student_post_history_post_fk FOREIGN KEY (post_id) REFERENCES student_posts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
