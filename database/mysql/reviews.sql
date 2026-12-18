-- FILE #970 · Customer reviews and ratings (addendum section 10) · see docs/FILE-MAP.md
-- A review belongs to one completed booking (a consultation, class or Book a Teacher session) or to one
-- confirmed course place whose course has ended. Nobody else can write one, so every review is from a real
-- client. Only reviews the administrator (or staff with reviews.moderate) approved are ever shown or counted.
-- Not in the data API (Policy): reached only through functions/v1/reviews.
CREATE TABLE IF NOT EXISTS reviews (
  id              CHAR(36)      NOT NULL PRIMARY KEY,
  user_id         CHAR(36)      NOT NULL,                -- the client who wrote it
  booking_id      CHAR(36)      NULL,                    -- what it is about: a completed booking...
  registration_id CHAR(36)      NULL,                    -- ...or a course place
  service_id      CHAR(36)      NULL,                    -- copied from the booking, for the ratings of a service
  course_id       CHAR(36)      NULL,
  consultant_id   CHAR(36)      NULL,                    -- the teacher or consultant who took the session
  context         VARCHAR(200)  NOT NULL,                -- shown with the review, e.g. "Oil painting class · Online"
  rating          TINYINT       NOT NULL,
  body            VARCHAR(2000) NULL,
  show_name       TINYINT(1)    NOT NULL DEFAULT 1,      -- 0: shown as "A CRDC client"
  display_name    VARCHAR(80)   NOT NULL,                -- first name and initial, taken from the profile when written
  status          VARCHAR(10)   NOT NULL DEFAULT 'pending',   -- pending | approved | hidden | removed
  moderated_by    CHAR(36)      NULL,
  moderated_at    DATETIME(6)   NULL,
  moderation_note VARCHAR(500)  NULL,                    -- staff only: why it was hidden or removed
  reply           VARCHAR(1000) NULL,                    -- optional public reply from CRDC
  created_at      DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY reviews_booking_uq (booking_id),
  UNIQUE KEY reviews_registration_uq (registration_id),
  KEY reviews_service_idx (service_id, status),
  KEY reviews_course_idx (course_id, status),
  KEY reviews_consultant_idx (consultant_id, status),
  KEY reviews_status_idx (status, created_at),
  KEY reviews_user_idx (user_id),
  CONSTRAINT reviews_rating_chk CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT reviews_status_chk CHECK (status IN ('pending', 'approved', 'hidden', 'removed')),
  CONSTRAINT reviews_subject_chk CHECK ((booking_id IS NOT NULL) + (registration_id IS NOT NULL) = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
