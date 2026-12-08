CREATE TABLE IF NOT EXISTS availability_staff_entries (
  guild_id TEXT NOT NULL,
  week_start TEXT NOT NULL,
  sprocket_player_id TEXT NOT NULL,
  slots_json TEXT NOT NULL DEFAULT '[]',
  entered_by_discord_id TEXT NOT NULL,
  source_text TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (guild_id, week_start, sprocket_player_id)
);

CREATE INDEX IF NOT EXISTS idx_availability_staff_week
  ON availability_staff_entries (guild_id, week_start);

CREATE INDEX IF NOT EXISTS idx_availability_staff_player
  ON availability_staff_entries (guild_id, sprocket_player_id, week_start);
