# ADR 0002: One protocol implementation plus an independent verifier

Status: Accepted (2026-11-29)

## Context
The specification forbids duplicated, conflicting protocol definitions (Section 7) and recommends a second, minimal-dependency verifier (Section 23).

## Decision
`packages/protocol` is the only TypeScript implementation; every other package imports it. `verifiers/python` is written independently from PROTOCOL.md using only the Python standard library. Both must reproduce `tests/protocol-vectors`, and CI checks that the vectors are deterministic.

## Consequences
Ambiguities in PROTOCOL.md surface as disagreements between the two implementations and are fixed in the document first (for example the exact Ed25519 verification equation and the governance file layout).
