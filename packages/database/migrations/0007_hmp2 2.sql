-- HMP 2 node state (docs/specification/HMP-2.md Sections 8 and 9). Public, rebuildable tables: every event row holds
-- the exact signed event, verified before insertion. The same tables serve Relays and Guardians.

CREATE TABLE hmp2_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  network TEXT NOT NULL,
  kind TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- segment(id, 16): queries for fewer bits use a range over this column.
  segment16 INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  signed_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  -- Root of the timestamp commitment that covers this event, once batched.
  timestamp_root TEXT,
  -- Set when this node no longer serves the content: retracted, filtered, policy.
  withheld_reason TEXT,
  withheld_by TEXT
);
CREATE INDEX hmp2_events_kind ON hmp2_events (kind, seq);
CREATE INDEX hmp2_events_author ON hmp2_events (author, seq);
CREATE INDEX hmp2_events_segment ON hmp2_events (segment16, seq);
CREATE INDEX hmp2_events_untimestamped ON hmp2_events (timestamp_root, seq);

-- Identifiers whose content this node does not hold (tombstones, Section 9.3).
CREATE TABLE hmp2_tombstones (
  id TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  by_id TEXT,
  created_at TEXT NOT NULL
);

-- Timestamp commitments made by this node (Section 7.1).
CREATE TABLE hmp2_timestamps (
  root TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  count INTEGER NOT NULL,
  ids_text TEXT NOT NULL,
  commitment_json TEXT NOT NULL,
  digest TEXT NOT NULL,
  status TEXT NOT NULL,
  ots_proof BLOB,
  calendars_json TEXT NOT NULL DEFAULT '[]',
  bitcoin_block_height INTEGER,
  bitcoin_time TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Timestamp proofs received from others for events this node holds (structure verified; Bitcoin part not checked here).
CREATE TABLE hmp2_timestamp_proofs (
  id TEXT NOT NULL,
  root TEXT NOT NULL,
  proof_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (id, root)
);

-- Sync cursors per peer and scope.
CREATE TABLE hmp2_sync_cursors (
  peer TEXT NOT NULL,
  scope TEXT NOT NULL,
  cursor TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (peer, scope)
);

-- Identifier lists of manifests made by this node (Section 4.4), published next to each manifest.
CREATE TABLE hmp2_manifest_lists (
  manifest_id TEXT PRIMARY KEY,
  ids_text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
