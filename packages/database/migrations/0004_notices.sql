-- Public: suppression retractions and key compromise notices (PROTOCOL.md Section 8).
CREATE TABLE suppression_retractions (
  notice_id TEXT PRIMARY KEY,
  signed_json TEXT NOT NULL,
  issued_at TEXT NOT NULL
);

CREATE TABLE key_compromise_notices (
  key_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  compromised_since TEXT NOT NULL,
  signed_json TEXT NOT NULL,
  issued_at TEXT NOT NULL
);
