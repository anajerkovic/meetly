-- Meetly database. Run with `npm run db:setup` (it also adds example data),
-- or paste into pgAdmin's Query Tool. WARNING: it deletes existing tables first.

DROP TABLE IF EXISTS place_votes, time_responses, place_options, time_options,
  hangouts, group_members, groups, users, session CASCADE;

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(60)  NOT NULL,
  nickname      VARCHAR(30),
  -- Stored lowercase, so the same email cannot register twice in different case.
  email         VARCHAR(255) NOT NULL UNIQUE,
  -- bcrypt hash, never the password itself.
  password_hash TEXT         NOT NULL,
  avatar_url    TEXT,
  -- Background colour of the initials avatar when there is no photo.
  avatar_color  VARCHAR(20)  NOT NULL DEFAULT 'mint',
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE groups (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(50)  NOT NULL,
  icon        VARCHAR(20)  NOT NULL,
  color       VARCHAR(20)  NOT NULL,
  description VARCHAR(200),
  -- The secret part of the invite link /join/:code.
  invite_code VARCHAR(40)  NOT NULL UNIQUE,
  created_by  INTEGER      REFERENCES users (id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Roles belong to a group: the same person can be admin here and a member elsewhere.
CREATE TABLE group_members (
  group_id  INTEGER     NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id   INTEGER     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role      VARCHAR(10) NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE hangouts (
  id              SERIAL PRIMARY KEY,
  group_id        INTEGER      NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  -- NULL when the organiser deleted their account.
  organizer_id    INTEGER      REFERENCES users (id) ON DELETE SET NULL,
  title           VARCHAR(80)  NOT NULL,
  description     VARCHAR(500),
  category        VARCHAR(20)  NOT NULL,
  voting_deadline TIMESTAMPTZ  NOT NULL,
  status          VARCHAR(10)  NOT NULL DEFAULT 'voting'
                  CHECK (status IN ('voting', 'confirmed', 'cancelled', 'done')),
  cancel_reason   VARCHAR(200),
  final_time_id   INTEGER,
  final_place_id  INTEGER,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE time_options (
  id               SERIAL PRIMARY KEY,
  hangout_id       INTEGER     NOT NULL REFERENCES hangouts (id) ON DELETE CASCADE,
  starts_at        TIMESTAMPTZ NOT NULL,
  -- Optional; without it a hangout counts as two hours long.
  duration_minutes INTEGER     CHECK (duration_minutes > 0)
);

CREATE TABLE place_options (
  id         SERIAL PRIMARY KEY,
  hangout_id INTEGER      NOT NULL REFERENCES hangouts (id) ON DELETE CASCADE,
  name       VARCHAR(80)  NOT NULL,
  address    VARCHAR(150),
  maps_url   VARCHAR(500),
  note       VARCHAR(60),
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Added after time_options and place_options exist, because hangouts points at them.
ALTER TABLE hangouts
  ADD FOREIGN KEY (final_time_id)  REFERENCES time_options (id) ON DELETE SET NULL,
  ADD FOREIGN KEY (final_place_id) REFERENCES place_options (id) ON DELETE SET NULL;

-- One answer per member per time option.
CREATE TABLE time_responses (
  time_option_id INTEGER    NOT NULL REFERENCES time_options (id) ON DELETE CASCADE,
  user_id        INTEGER    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  answer         VARCHAR(5) NOT NULL CHECK (answer IN ('yes', 'maybe', 'no')),
  PRIMARY KEY (time_option_id, user_id)
);

-- A member can vote for several places.
CREATE TABLE place_votes (
  place_option_id INTEGER NOT NULL REFERENCES place_options (id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (place_option_id, user_id)
);

-- Login sessions (connect-pg-simple). Same layout as the package's own table.sql.
CREATE TABLE session (
  sid    VARCHAR      NOT NULL PRIMARY KEY,
  sess   JSON         NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX session_expire_idx ON session (expire);
