# ADR 0001: The archive is the source of truth

Status: Accepted (2026-11-29)

## Context
Databases, cloud accounts and websites will not survive for centuries. The specification requires that the complete public archive be reconstructable by independent parties (Sections 3.21–3.22, 17).

## Decision
Published history exists only as signed, certified block objects in the archive layout of PROTOCOL.md Section 12. All database tables about published content (`block_index`, `published_messages`) are derived and rebuildable with `rebuildIndex`. Private operational data (submissions, moderation notes, reports) is never part of the archive.

## Consequences
Any verified copy (a Guardian disk, an export, a library deposit) is as authoritative as the original. Index loss is an inconvenience, not a data loss. The Genesis Test exercises this path.
