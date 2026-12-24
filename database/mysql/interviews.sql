-- FILE #983 · DATABASE: collaboration interviews: dates, interviewers, assessments, the interview room · see docs/FILE-MAP.md
-- Read and written only through functions/v1/collab-interviews (api/lib/Interviews.php, InterviewRoom.php). Never served by the data API.

CREATE TABLE IF NOT EXISTS collab_settings (
  name       VARCHAR(40)  NOT NULL PRIMARY KEY,                  -- criteria | recording_days | guidelines
  value      JSON         NOT NULL,
  updated_by CHAR(36)     NULL,
  updated_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collab_interviews (
  id            CHAR(36)     NOT NULL PRIMARY KEY,
  no            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,  -- shown as CRDC-INT-00001
  request_id    CHAR(36)     NOT NULL,
  starts_at     DATETIME(6)  NOT NULL,
  minutes       SMALLINT UNSIGNED NOT NULL,                      -- expected duration
  instructions  TEXT         NULL,                               -- read by the applicant and the interviewers
  internal_note TEXT         NULL,                               -- read by the interviewers and the administrator
  status        VARCHAR(10)  NOT NULL DEFAULT 'scheduled',       -- scheduled | live | completed | cancelled
  created_by    CHAR(36)     NULL,
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  moved         SMALLINT UNSIGNED NOT NULL DEFAULT 0,            -- how often it was rescheduled
  started_at    DATETIME(6)  NULL,                               -- the host let the applicant in
  ended_at      DATETIME(6)  NULL,
  ended_by      CHAR(36)     NULL,
  cancel_reason TEXT         NULL,
  summary       TEXT         NULL,                               -- the administrator's final internal summary
  summary_at    DATETIME(6)  NULL,
  told_day      TINYINT(1)   NOT NULL DEFAULT 0,                 -- reminders already sent
  told_hour     TINYINT(1)   NOT NULL DEFAULT 0,
  room          VARCHAR(60)  NULL,                               -- name of the room at the video service
  room_url      VARCHAR(200) NULL,
  rec           VARCHAR(8)   NOT NULL DEFAULT 'off',             -- off | asking | on
  rec_used      TINYINT(1)   NOT NULL DEFAULT 0,
  rec_gone_at   DATETIME(6)  NULL,                               -- the recordings were deleted
  show_state    JSON         NULL,                               -- portfolio presentation: item, page, zoom, place, by whom
  KEY collab_interviews_request_idx (request_id, starts_at),
  KEY collab_interviews_when_idx (status, starts_at),
  CONSTRAINT collab_interviews_status_chk CHECK (status IN ('scheduled', 'live', 'completed', 'cancelled')),
  CONSTRAINT collab_interviews_request_fk FOREIGN KEY (request_id) REFERENCES collaboration_requests(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collab_interviewers (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  no           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,   -- shown as CRDC-IVR-00001
  interview_id CHAR(36)     NOT NULL,
  user_id      CHAR(36)     NOT NULL,
  name         VARCHAR(200) NOT NULL,                            -- kept when the account is deleted
  host         TINYINT(1)   NOT NULL DEFAULT 0,
  added_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  removed_at   DATETIME(6)  NULL,
  UNIQUE KEY collab_interviewers_one (interview_id, user_id),
  KEY collab_interviewers_user_idx (user_id),
  CONSTRAINT collab_interviewers_fk FOREIGN KEY (interview_id) REFERENCES collab_interviews(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collab_assessments (
  id             CHAR(36)     NOT NULL PRIMARY KEY,
  no             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE, -- shown as CRDC-ASM-00001
  interview_id   CHAR(36)     NOT NULL,
  user_id        CHAR(36)     NOT NULL,
  name           VARCHAR(200) NOT NULL,
  scores         JSON         NOT NULL,                          -- {criterion: 1 to 5}
  criteria       JSON         NOT NULL,                          -- the criteria as they were then
  recommendation VARCHAR(12)  NULL,                              -- strong_yes | yes | unsure | no
  comments       TEXT         NULL,
  submitted_at   DATETIME(6)  NULL,                              -- empty: still a draft, only its writer sees it
  updated_at     DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE KEY collab_assessments_one (interview_id, user_id),
  CONSTRAINT collab_assessments_fk FOREIGN KEY (interview_id) REFERENCES collab_interviews(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collab_room_people (
  interview_id CHAR(36)     NOT NULL,
  user_id      CHAR(36)     NOT NULL,
  name         VARCHAR(200) NOT NULL,
  role         VARCHAR(13)  NOT NULL,                            -- applicant | interviewer | administrator
  state        VARCHAR(8)   NOT NULL,                            -- waiting | in | left | removed
  hand_at      DATETIME(6)  NULL,
  consent      TINYINT(1)   NULL,                                -- recording: empty = not answered
  first_in     DATETIME(6)  NULL,
  seen_at      DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  seconds      INT UNSIGNED NOT NULL DEFAULT 0,                  -- time spent in the room
  PRIMARY KEY (interview_id, user_id),
  CONSTRAINT collab_room_people_fk FOREIGN KEY (interview_id) REFERENCES collab_interviews(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collab_room_messages (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  interview_id CHAR(36)     NOT NULL,
  user_id      CHAR(36)     NULL,                                -- empty: a line written by the website
  name         VARCHAR(200) NOT NULL,
  team         TINYINT(1)   NOT NULL DEFAULT 0,                  -- 1: only the interviewers and the administrator read it
  body         TEXT         NOT NULL,
  at           DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY collab_room_messages_idx (interview_id, id),
  CONSTRAINT collab_room_messages_fk FOREIGN KEY (interview_id) REFERENCES collab_interviews(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS collab_room_notes (
  interview_id CHAR(36)     NOT NULL,
  user_id      CHAR(36)     NOT NULL,
  file_id      CHAR(36)     NOT NULL,                            -- a portfolio file, or the interview's own id for general notes
  marked       TINYINT(1)   NOT NULL DEFAULT 0,                  -- important
  note         TEXT         NULL,
  updated_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (interview_id, user_id, file_id),
  CONSTRAINT collab_room_notes_fk FOREIGN KEY (interview_id) REFERENCES collab_interviews(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
