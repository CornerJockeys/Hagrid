ALTER TABLE ncp_records
  ADD COLUMN round_ids_json TEXT NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_ncp_records_match_rounds
  ON ncp_records (guild_id, season_number, match_id, status, voided_at);
