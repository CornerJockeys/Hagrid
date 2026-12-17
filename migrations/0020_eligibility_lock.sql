CREATE TABLE IF NOT EXISTS eligibility_lock_snapshots (
  season_number INTEGER PRIMARY KEY,
  snapshot_json TEXT NOT NULL
);
