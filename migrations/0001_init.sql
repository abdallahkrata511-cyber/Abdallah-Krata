-- Cloudflare D1 Schema for Al-Sadiq ("الصادق") Commercial Licensing & Trial Guard
-- Execute cleanly via: wrangler d1 migrations apply alsadiq-licenses-db --remote
-- Or paste into Cloudflare Dashboard -> Storage & Databases -> D1 -> Console.

-- 1. Persistent hardware trial anchors (prevents fresh 7-day trials after uninstall/reinstall)
CREATE TABLE IF NOT EXISTS hardware_trial_anchors (
  hardware_token TEXT PRIMARY KEY,
  first_device_id TEXT NOT NULL,
  trial_started_at INTEGER NOT NULL,
  trial_expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. Device trial registry (authoritative server clock timestamps per device_id)
CREATE TABLE IF NOT EXISTS device_trials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL UNIQUE,
  hardware_token TEXT,
  trial_started_at INTEGER NOT NULL,
  trial_expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  sync_count INTEGER NOT NULL DEFAULT 1,
  is_blocked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_trials_hw ON device_trials(hardware_token);

-- 3. Permanent device-bound licenses (PRIMARY KEY on device_id prevents accidental duplicate licenses)
CREATE TABLE IF NOT EXISTS licenses (
  device_id TEXT PRIMARY KEY,
  license_id TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL CHECK (plan IN ('permanent', 'commercial_lifetime')),
  merchant_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  issued_at TEXT NOT NULL,
  certificate_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  reissued_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_licenses_license_id ON licenses(license_id);

-- 4. Immutable audit log of license issuance and replacement events
CREATE TABLE IF NOT EXISTS license_issuance_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  license_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL,
  plan TEXT NOT NULL,
  merchant_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT 'admin_activator',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_issuance_logs_device ON license_issuance_logs(device_id, created_at);

-- 5. Anti-abuse / brute-force rate-limit buckets (keyed by non-PII SHA-256 IP hash + route)
CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  blocked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
