CREATE TABLE IF NOT EXISTS user_google_calendars (
  user_id BIGINT NOT NULL PRIMARY KEY,
  refresh_token_encrypted TEXT NOT NULL,
  google_email VARCHAR(320) NULL,
  connected_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
