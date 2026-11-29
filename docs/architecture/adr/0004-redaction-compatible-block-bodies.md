# ADR 0004: Block bodies commit to entry digests

Status: Accepted (2026-11-29)

## Context
Lawful suppression must not break verification of history (Specification principle 26, Section 36.5).

## Decision
`body_hash` is computed over the ordered list of `entry_digest` values, and the Merkle root over message identifiers. A holder may replace an entry with a tombstone containing its message identifier and entry digest; the block still verifies completely.

## Consequences
Verifiers distinguish "content unavailable at this source" from tampering. Holders can apply suppression notices locally without coordination.
