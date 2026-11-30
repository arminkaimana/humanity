-- Participant enrollment (Specification Section 49). Public tables: every row comes from a record signed by the
-- participant's own key, and nothing here grants authority. Witness authority comes only from governance transitions.
CREATE TABLE witness_candidacies (
  key_id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  status TEXT NOT NULL,
  signed_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);

ALTER TABLE guardian_registry ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE guardian_registry ADD COLUMN announcement_json TEXT;
ALTER TABLE guardian_registry ADD COLUMN announced_at TEXT;
ALTER TABLE guardian_registry ADD COLUMN receipt_json TEXT;
-- 1 when the latest receipt names a block this node also holds at that height, 0 when it contradicts this node's
-- history, NULL when it could not be compared (the Guardian is ahead of this node).
ALTER TABLE guardian_registry ADD COLUMN receipt_consistent INTEGER;
ALTER TABLE guardian_registry ADD COLUMN receipt_complete INTEGER;
