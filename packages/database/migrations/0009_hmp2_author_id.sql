-- Author key identifiers of HMP 2 events (docs/specification/HMP-2.md Section 8.1, HIP-0004). Composite public keys are
-- 2646 characters, so clients look up an author by its key_id: a contact card carries the key_id, not the key.
ALTER TABLE hmp2_events ADD COLUMN author_id TEXT;
CREATE INDEX hmp2_events_author_id ON hmp2_events (author_id, seq);
