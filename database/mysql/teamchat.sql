-- FILE #977 · DATABASE: messages: staff with the administrator, groups, and students and artist collaborators with each other · see docs/FILE-MAP.md
-- Read and written only through functions/v1/team-chat (api/lib/TeamChat.php). Never served by the data API.
CREATE TABLE IF NOT EXISTS team_chats (
  id         CHAR(36)     NOT NULL PRIMARY KEY,
  kind       VARCHAR(10)  NOT NULL,                        -- direct (one person and the administrator) | group | pair (two students or artist collaborators)
  name       VARCHAR(120) NULL,                            -- groups only
  person_id  CHAR(36)     NULL,                            -- direct only: the staff member
  created_by CHAR(36)     NULL,
  created_at DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  closed_at  DATETIME(6)  NULL,                            -- a group the administrator ended; kept, no longer shown
  a_id       CHAR(36)     NULL,                            -- pair only: who wrote first (a student who asks an artist)
  b_id       CHAR(36)     NULL,                            -- pair only: the other one
  pair_key   VARCHAR(73)  NULL,                            -- both ids, the smaller first: two people have one conversation
  state      VARCHAR(10)  NOT NULL DEFAULT 'open',         -- pair: asked (artist answers) > accepted (administrator approves) > open; declined, refused, stopped
  state_at   DATETIME(6)  NULL,
  group_no    INT UNSIGNED NULL,                           -- groups only: shown as CRDC-GRP-001; job orders are given to these groups
  reported_at DATETIME(6) NULL,                            -- one of the two asked the administrator to look
  UNIQUE KEY team_chats_person_uq (person_id),
  CONSTRAINT team_chats_kind_chk CHECK (kind IN ('direct', 'group', 'pair')),
  CONSTRAINT team_chats_state_chk CHECK (state IN ('open', 'asked', 'accepted', 'declined', 'refused', 'stopped')),
  UNIQUE KEY team_chats_group_uq (group_no),
  UNIQUE KEY team_chats_pair_uq (pair_key),
  KEY team_chats_a_idx (a_id),
  KEY team_chats_b_idx (b_id),
  CONSTRAINT team_chats_a_fk FOREIGN KEY (a_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT team_chats_b_fk FOREIGN KEY (b_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT team_chats_person_fk FOREIGN KEY (person_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT team_chats_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Who is in a group, and how far each person has read any conversation. (Administrators may open every one.)
CREATE TABLE IF NOT EXISTS team_chat_members (
  chat_id   CHAR(36)        NOT NULL,
  user_id   CHAR(36)        NOT NULL,
  member    TINYINT(1)      NOT NULL DEFAULT 1,            -- 0: only a reading mark
  last_read BIGINT UNSIGNED NOT NULL DEFAULT 0,            -- the newest message this person has seen
  seen_at   DATETIME(6)     NULL,                          -- when they last had the conversation open
  PRIMARY KEY (chat_id, user_id),
  KEY team_chat_members_user_idx (user_id),
  CONSTRAINT team_chat_members_chat_fk FOREIGN KEY (chat_id) REFERENCES team_chats(id) ON DELETE CASCADE,
  CONSTRAINT team_chat_members_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS team_messages (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  chat_id     CHAR(36)        NOT NULL,
  sender_id   CHAR(36)        NULL,
  sender_name VARCHAR(200)    NULL,                        -- kept, so the conversation stays readable after an account is removed
  body        TEXT            NULL,
  files       JSON            NOT NULL,                    -- [{path, name, size}] in the private chat folder
  revision_id CHAR(36)        NULL,                        -- a submission this message is about
  reply_to    BIGINT UNSIGNED NULL,
  created_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  deleted_at  DATETIME(6)     NULL,                        -- taken back by the sender: its words and files are emptied
  KEY team_messages_chat_idx (chat_id, id),
  CONSTRAINT team_messages_chat_fk FOREIGN KEY (chat_id) REFERENCES team_chats(id) ON DELETE CASCADE,
  CONSTRAINT team_messages_sender_fk FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- People whose messages the administrator suspended: they can read, and write only to the administrator (staff).
CREATE TABLE IF NOT EXISTS team_chat_off (
  user_id CHAR(36)    NOT NULL PRIMARY KEY,
  off_at  DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT team_chat_off_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
