-- Humanity operational database, schema version 1.
-- This database is an operational convenience, NOT the source of historical truth.
-- Public tables marked "derived" can be rebuilt from verified archival blocks.
-- Compatible with SQLite and Cloudflare D1.

-- Private: submissions before publication. Deleted under retention rules.
CREATE TABLE submissions (
  receipt_id TEXT PRIMARY KEY,
  receipt_secret_hash TEXT NOT NULL,
  message_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  author_signature TEXT,
  content_fingerprint TEXT NOT NULL,
  content_simhash TEXT NOT NULL,
  language TEXT NOT NULL,
  state TEXT NOT NULL,
  risk TEXT,
  risk_reasons TEXT,
  review_type TEXT,
  moderation_json TEXT,
  rejection_reason TEXT,
  partner_key_id TEXT,
  withdrawal_ends_at TEXT,
  block_height INTEGER,
  block_index INTEGER,
  appeal_state TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_at TEXT
);
CREATE UNIQUE INDEX submissions_message_id ON submissions (message_id);
CREATE INDEX submissions_state ON submissions (state, updated_at);
CREATE INDEX submissions_window ON submissions (state, withdrawal_ends_at);
CREATE INDEX submissions_fingerprint ON submissions (content_fingerprint);
CREATE INDEX submissions_created ON submissions (created_at);

-- Private: moderation decisions and notes (never exported).
CREATE TABLE moderation_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_id TEXT NOT NULL,
  reviewer_key_id TEXT,
  decision TEXT NOT NULL,
  reason_code TEXT,
  note TEXT,
  stage TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX moderation_decisions_receipt ON moderation_decisions (receipt_id);

-- Operational: blocks being prepared, certified and replicated.
CREATE TABLE publication_blocks (
  height INTEGER PRIMARY KEY,
  epoch INTEGER NOT NULL,
  block_hash TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL,
  header_json TEXT NOT NULL,
  body_json TEXT NOT NULL,
  publisher_signature_json TEXT NOT NULL,
  witness_signatures_json TEXT NOT NULL DEFAULT '[]',
  certificate_json TEXT,
  replicas_json TEXT NOT NULL DEFAULT '[]',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Derived, public: finalized blocks.
CREATE TABLE block_index (
  height INTEGER PRIMARY KEY,
  epoch INTEGER NOT NULL,
  block_hash TEXT NOT NULL UNIQUE,
  previous_block_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  message_count INTEGER NOT NULL,
  first_message_sequence INTEGER NOT NULL,
  last_message_sequence INTEGER NOT NULL,
  merkle_root TEXT NOT NULL,
  anchor_date TEXT
);

-- Derived, public: finalized messages (search index).
CREATE TABLE published_messages (
  message_id TEXT PRIMARY KEY,
  sequence INTEGER NOT NULL UNIQUE,
  block_height INTEGER NOT NULL,
  block_index INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  created_year INTEGER NOT NULL,
  language TEXT NOT NULL,
  country TEXT,
  category TEXT NOT NULL,
  recipient_type TEXT NOT NULL,
  recipient_year INTEGER,
  identity_type TEXT NOT NULL,
  display_name TEXT,
  lineage_tag TEXT,
  author_key_id TEXT,
  content TEXT NOT NULL,
  search_text TEXT NOT NULL,
  suppressed_scope TEXT
);
CREATE INDEX published_messages_language ON published_messages (language, sequence);
CREATE INDEX published_messages_category ON published_messages (category, sequence);
CREATE INDEX published_messages_country ON published_messages (country, sequence);
CREATE INDEX published_messages_recipient ON published_messages (recipient_year, sequence);
CREATE INDEX published_messages_year ON published_messages (created_year, sequence);
CREATE INDEX published_messages_lineage ON published_messages (lineage_tag);
CREATE INDEX published_messages_author ON published_messages (author_key_id);
CREATE INDEX published_messages_block ON published_messages (block_height, block_index);

-- Operational: storage replicas of archival objects.
CREATE TABLE storage_locations (
  object_key TEXT NOT NULL,
  store TEXT NOT NULL,
  location TEXT,
  sha256 TEXT NOT NULL,
  verified_at TEXT,
  status TEXT NOT NULL,
  PRIMARY KEY (object_key, store)
);

-- Operational: asynchronous jobs (transactional outbox).
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  state TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  run_after TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX jobs_ready ON jobs (state, run_after);

-- Public: daily anchoring.
CREATE TABLE anchors (
  date TEXT PRIMARY KEY,
  commitment_json TEXT NOT NULL,
  digest TEXT NOT NULL,
  status TEXT NOT NULL,
  ots_proof BLOB,
  bitcoin_block_height INTEGER,
  calendars_json TEXT NOT NULL DEFAULT '[]',
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Public: governance.
CREATE TABLE governance_transitions (
  to_epoch INTEGER PRIMARY KEY,
  transition_hash TEXT NOT NULL UNIQUE,
  certificate_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Public: suppression notices, collections, context releases.
CREATE TABLE suppression_notices (
  notice_id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  signed_json TEXT NOT NULL,
  issued_at TEXT NOT NULL
);
CREATE INDEX suppression_message ON suppression_notices (message_id);

CREATE TABLE collections (
  collection_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  signed_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Private: reports on published messages. Never exported.
CREATE TABLE content_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  details TEXT,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Private: administrative access by Ed25519 key.
CREATE TABLE administrative_users (
  key_id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  label TEXT NOT NULL,
  role TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE administrative_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE request_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);

-- Private, short-lived: abuse control counters keyed by daily-rotating HMAC identifiers. No IP addresses.
CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);

-- Public: Guardian registry (self-reported) and availability receipts (verified).
CREATE TABLE guardian_registry (
  guardian_key_id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  label TEXT,
  endpoint TEXT,
  kind TEXT NOT NULL,
  region TEXT,
  registered_at TEXT NOT NULL,
  last_receipt_at TEXT,
  last_verified_height INTEGER,
  last_verified_hash TEXT
);

-- Public: institutional deposits and archive snapshots.
CREATE TABLE deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institution TEXT NOT NULL,
  snapshot_hash TEXT NOT NULL,
  identifier TEXT NOT NULL,
  deposited_at TEXT NOT NULL,
  verified_at TEXT,
  status TEXT NOT NULL
);

CREATE TABLE archive_snapshots (
  snapshot_hash TEXT PRIMARY KEY,
  head_height INTEGER NOT NULL,
  head_hash TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Operational configuration and coordinator leases.
CREATE TABLE operational_configuration (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE leases (
  name TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Daily counters for budgets and quotas.
CREATE TABLE usage_counters (
  day TEXT NOT NULL,
  counter TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (day, counter)
);
