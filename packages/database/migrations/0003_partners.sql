-- Partner-assisted submission (Specification Section 42.3).
-- A partner is authorized by a signed partner_authorization record from an approver key in governance.
CREATE TABLE partners (
  key_id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  partner_name TEXT NOT NULL,
  authorization_json TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  daily_limit INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
