-- Transient HMP 2 events (docs/specification/HMP-2.md Section 3.7, HIP-0003): key packages and MLS messages expire
-- from Relays and are never archived. expires_at is copied from the body; mailbox from mls_message bodies.
ALTER TABLE hmp2_events ADD COLUMN expires_at TEXT;
ALTER TABLE hmp2_events ADD COLUMN mailbox TEXT;
CREATE INDEX hmp2_events_expires ON hmp2_events (expires_at);
CREATE INDEX hmp2_events_mailbox ON hmp2_events (mailbox, seq);
