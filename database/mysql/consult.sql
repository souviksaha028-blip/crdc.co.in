-- FILE #938 · Booking availability, consultants, classes and course sessions · see docs/FILE-MAP.md
-- Consultants (people who lead consultations and classes; no login needed), the services each one
-- offers, and scheduled group classes, workshops and multi-session courses with their seats.
-- New columns on booking_settings, services, service_categories, availability_rules,
-- availability_exceptions and bookings are added by api/setup.php (and are in schema.sql for new sites).
-- Safe to run again (api/setup.php runs it on every upgrade).

CREATE TABLE IF NOT EXISTS consultants (
  id          CHAR(36)     NOT NULL PRIMARY KEY,
  user_id     CHAR(36)     NULL,                     -- their CRDC staff account, if they have one
  name        VARCHAR(200) NOT NULL,
  title       VARCHAR(200) NULL,                     -- e.g. "Sculptor and material researcher"
  email       VARCHAR(255) NULL,                     -- assignment emails go here (never shown publicly)
  phone       VARCHAR(50)  NULL,
  bio         TEXT         NULL,
  photo       TEXT         NULL,
  max_per_day INT          NULL,                     -- NULL: only the studio and service limits apply
  auto_assign TINYINT(1)   NOT NULL DEFAULT 1,       -- may be picked automatically for their services
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  sort        INT          NOT NULL DEFAULT 0,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY consultants_user_idx (user_id),
  CONSTRAINT consultants_limit_chk CHECK (max_per_day IS NULL OR max_per_day > 0),
  CONSTRAINT consultants_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Which services each consultant offers (automatic assignment only picks from these).
CREATE TABLE IF NOT EXISTS consultant_services (
  id            CHAR(36) NOT NULL PRIMARY KEY,
  consultant_id CHAR(36) NOT NULL,
  service_id    CHAR(36) NOT NULL,
  UNIQUE KEY consultant_services_pair (consultant_id, service_id),
  KEY consultant_services_service_idx (service_id),
  CONSTRAINT consultant_services_consultant_fk FOREIGN KEY (consultant_id) REFERENCES consultants(id) ON DELETE CASCADE,
  CONSTRAINT consultant_services_service_fk FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A group class, workshop or course: one or more scheduled sessions sharing a number of seats.
-- booking 'session': clients book one session at a time (weekly class, monthly workshop, one-time session).
-- booking 'series':  clients book the whole course (all sessions) at the service's total price.
CREATE TABLE IF NOT EXISTS class_series (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  service_id    CHAR(36)     NOT NULL,
  title         VARCHAR(300) NULL,
  recurrence    VARCHAR(10)  NOT NULL DEFAULT 'weekly',
  booking       VARCHAR(10)  NOT NULL DEFAULT 'session',
  consultant_id CHAR(36)     NULL,
  capacity      INT          NOT NULL,
  mode          VARCHAR(10)  NOT NULL DEFAULT 'in_person',
  location      TEXT         NULL,
  notes         TEXT         NULL,
  status        VARCHAR(10)  NOT NULL DEFAULT 'open',
  created_by    CHAR(36)     NULL,
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  KEY class_series_service_idx (service_id, status),
  CONSTRAINT class_series_recurrence_chk CHECK (recurrence IN ('once', 'weekly', 'monthly', 'custom')),
  CONSTRAINT class_series_booking_chk CHECK (booking IN ('session', 'series')),
  CONSTRAINT class_series_capacity_chk CHECK (capacity BETWEEN 1 AND 500),
  CONSTRAINT class_series_mode_chk CHECK (mode IN ('online', 'in_person')),
  CONSTRAINT class_series_status_chk CHECK (status IN ('open', 'closed', 'cancelled')),
  CONSTRAINT class_series_service_fk FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT,
  CONSTRAINT class_series_consultant_fk FOREIGN KEY (consultant_id) REFERENCES consultants(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS class_sessions (
  id            CHAR(36)    NOT NULL PRIMARY KEY,
  series_id     CHAR(36)    NOT NULL,
  service_id    CHAR(36)    NOT NULL,
  seq           INT         NOT NULL DEFAULT 1,
  starts_at     DATETIME(6) NOT NULL,
  ends_at       DATETIME(6) NOT NULL,
  consultant_id CHAR(36)    NULL,
  status        VARCHAR(10) NOT NULL DEFAULT 'scheduled',
  created_at    DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY class_sessions_series_idx (series_id, seq),
  KEY class_sessions_service_idx (service_id, starts_at),
  KEY class_sessions_consultant_idx (consultant_id, starts_at),
  CONSTRAINT class_sessions_time_chk CHECK (ends_at > starts_at),
  CONSTRAINT class_sessions_status_chk CHECK (status IN ('scheduled', 'cancelled')),
  CONSTRAINT class_sessions_series_fk FOREIGN KEY (series_id) REFERENCES class_series(id) ON DELETE CASCADE,
  CONSTRAINT class_sessions_consultant_fk FOREIGN KEY (consultant_id) REFERENCES consultants(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
