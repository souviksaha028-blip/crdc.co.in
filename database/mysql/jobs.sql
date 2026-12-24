-- FILE #978 · DATABASE: job orders, the people who do them, and what they write about them · see docs/FILE-MAP.md
-- Read and written only through functions/v1/jobs (api/lib/Jobs.php). Never served by the data API.
CREATE TABLE IF NOT EXISTS job_orders (
  id           CHAR(36)        NOT NULL PRIMARY KEY,
  no           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,   -- shown as CRDC-JO-0001
  title        VARCHAR(160)    NOT NULL,
  details      TEXT            NULL,
  place        VARCHAR(160)    NULL,
  priority     VARCHAR(10)     NOT NULL DEFAULT 'normal',
  due_on       DATE            NULL,                             -- the last day, India time
  files        JSON            NOT NULL,                         -- [{path, name, size}] in the private job storage
  created_by   CHAR(36)        NULL,
  creator_name VARCHAR(200)    NULL,                             -- kept, so the list stays readable after an account is removed
  created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  cancelled_at DATETIME(6)     NULL,
  group_id     CHAR(36)        NULL,                             -- the group that does it (team_chats)
  request_id   CHAR(36)        NULL,                             -- the project it belongs to (requests)
  deleted_at   DATETIME(6)     NULL,                             -- deleted by the administrator: only they still see it, and can restore it
  deleted_by   CHAR(36)        NULL,
  deleter_name VARCHAR(200)    NULL,
  delete_reason TEXT           NULL,
  deleted_status VARCHAR(24)   NULL,                             -- the status it had (job_status_log)
  KEY job_orders_group_idx (group_id),
  KEY job_orders_due_idx (due_on),
  KEY job_orders_creator_idx (created_by),
  CONSTRAINT job_orders_priority_chk CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  CONSTRAINT job_orders_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One line per person: everybody has their own progress in the same job order.
-- declined: the person was let off the job. Nobody declines by themselves; they ask (ask_at) and the giver or the administrator decides.
CREATE TABLE IF NOT EXISTS job_people (
  job_id      CHAR(36)     NOT NULL,
  user_id     CHAR(36)     NOT NULL,
  name        VARCHAR(200) NOT NULL,
  status      VARCHAR(12)  NOT NULL DEFAULT 'new',
  status_at   DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  seen_at     DATETIME(6)  NULL,                                 -- first opened
  reminded_on DATE         NULL,                                 -- the due date they were reminded of
  area        VARCHAR(160) NULL,                                 -- programme or work area: Home page, Gallery...
  task        VARCHAR(1000) NULL,                                -- this person's own part
  given_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  ask_at      DATETIME(6)  NULL,                                 -- asked: "I cannot do it right now", not answered yet
  ask_text    TEXT         NULL,
  ask_until   DATE         NULL,                                 -- when they could do it
  later_until DATE         NULL,                                 -- the later last day this person was given
  reopened_at DATETIME(6)  NULL,                                 -- done, then opened again by the administrator
  PRIMARY KEY (job_id, user_id),
  KEY job_people_user_idx (user_id, status),
  CONSTRAINT job_people_status_chk CHECK (status IN ('new', 'accepted', 'in_progress', 'done', 'checked', 'returned', 'completed', 'rejected', 'declined')),
  CONSTRAINT job_people_job_fk FOREIGN KEY (job_id) REFERENCES job_orders(id) ON DELETE CASCADE,
  CONSTRAINT job_people_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS job_notes (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  job_id     CHAR(36)        NOT NULL,
  user_id    CHAR(36)        NULL,
  user_name  VARCHAR(200)    NOT NULL,
  about      VARCHAR(200)    NULL,                               -- whose progress changed, when it was not the writer's own
  status     VARCHAR(12)     NULL,                               -- the step taken with this note
  body       TEXT            NULL,
  files      JSON            NOT NULL,
  created_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  KEY job_notes_job_idx (job_id, id),
  CONSTRAINT job_notes_job_fk FOREIGN KEY (job_id) REFERENCES job_orders(id) ON DELETE CASCADE,
  CONSTRAINT job_notes_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
