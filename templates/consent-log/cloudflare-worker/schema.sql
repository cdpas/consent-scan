CREATE TABLE IF NOT EXISTS consent_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  consent_id TEXT NOT NULL,
  action TEXT,                  -- "first", "change", "renewed" (asked again for a new service) or "signal" (Global Privacy Control)
  accept_type TEXT,             -- "all", "necessary" or "custom"
  accepted TEXT,                -- comma-separated categories
  rejected TEXT,
  consent_timestamp TEXT,
  last_consent_timestamp TEXT,
  revision INTEGER,
  banner_version TEXT,          -- hash of the banner texts the visitor saw
  language TEXT,
  page TEXT,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS consent_log_id ON consent_log (consent_id);
