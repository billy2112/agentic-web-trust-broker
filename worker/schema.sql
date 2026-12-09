CREATE TABLE IF NOT EXISTS attestations (
  id TEXT PRIMARY KEY,
  site_url TEXT NOT NULL,
  verdict TEXT NOT NULL,
  evidence TEXT,
  attestor_pubkey TEXT,
  signature TEXT,
  ts INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attestations_site ON attestations(site_url);
CREATE INDEX IF NOT EXISTS idx_attestations_created ON attestations(created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  ip TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip, day)
);
