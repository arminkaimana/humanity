# Architecture decision records

ADRs 0001–0006 record decisions made for HMP 1. HMP 1 was retired on 2026-11-30 ([HIP-0001](../../hips/hip-0001-permissionless-memory-protocol.md)); these records are kept as history.

| ADR | HMP 2 status |
| --- | --- |
| 0001 Archive is the source of truth | Still true: archives of signed events are the source of truth; databases are caches |
| 0002 One implementation plus an independent verifier | Still true: `packages/protocol` and `verifiers/python/hmp2_verify.py` |
| 0003 Witnessed single-publisher ledger | Superseded by HIP-0001: no publisher, no quorum, no global chain |
| 0004 Redaction-compatible block bodies | Superseded: tombstones per event (HMP-2 Section 9.3) |
| 0005 Package consolidation | Partly superseded: the SDK and storage packages were removed with HMP 1 |
| 0006 Moderation classifier fails closed | Still true for the official relay's content check |

New decisions are recorded as HIPs.
