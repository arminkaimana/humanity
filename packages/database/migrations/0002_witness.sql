-- Witness node state (Specification Section 9.2). A Witness persists every signing decision
-- before returning a signature, and never signs two different blocks at the same epoch and height.

CREATE TABLE witness_blocks (
  height INTEGER PRIMARY KEY,
  epoch INTEGER NOT NULL,
  block_hash TEXT NOT NULL UNIQUE,
  header_json TEXT NOT NULL,
  certificate_json TEXT,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE witness_decisions (
  epoch INTEGER NOT NULL,
  height INTEGER NOT NULL,
  block_hash TEXT NOT NULL,
  signature_json TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  PRIMARY KEY (epoch, height)
);

CREATE TABLE witness_seals (
  epoch INTEGER PRIMARY KEY,
  last_height INTEGER NOT NULL,
  last_block_hash TEXT NOT NULL,
  signature_json TEXT NOT NULL,
  sealed_at TEXT NOT NULL
);

-- Conflicting proposals are preserved as evidence (Section 9.6).
CREATE TABLE witness_equivocation_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  epoch INTEGER NOT NULL,
  height INTEGER NOT NULL,
  signed_hash TEXT NOT NULL,
  conflicting_hash TEXT NOT NULL,
  conflicting_header_json TEXT NOT NULL,
  received_at TEXT NOT NULL
);
