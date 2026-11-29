# ADR 0003: Witnessed single-publisher ledger, not a new consensus protocol

Status: Accepted (2026-11-29)

## Context
The MVP must not invent a permissionless consensus mechanism (Section 4.2) but must prevent unilateral rewriting of history.

## Decision
One publisher per governance epoch proposes blocks; independent Witnesses verify, persist and sign; a block is final with the epoch's quorum (3 of 4 in production). Witnesses persist one decision per (epoch, height) and refuse conflicting proposals, keeping them as evidence. Bitcoin timestamps via OpenTimestamps provide external evidence of existence.

## Consequences
Safety holds with at most one faulty Witness out of four. Liveness requires quorum; without it publication halts but the archive stays readable. Moving to a decentralized consensus layer is a future protocol version.
