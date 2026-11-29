# Implementation plan and milestone reports

Milestones follow Specification Section 31 (with the version 1.1 additions). Each report lists what was delivered, how it was verified, and what remains. "Implemented" means working code with automated tests; "simulated" means exercised only with mocks or a local simulation; "pending human" means it cannot be completed by software alone.

Status as of 2026-11-29.

## Milestone 0 — Project foundation: complete

Delivered: repository scaffold (pnpm TypeScript monorepo), [AGENTS.md](AGENTS.md), [ARCHITECTURE.md](ARCHITECTURE.md) with ADRs, [PROTOCOL.md](PROTOCOL.md) including the domain separator registry, [THREAT_MODEL.md](THREAT_MODEL.md), [GOVERNANCE.md](GOVERNANCE.md), [GENESIS_TEST.md](GENESIS_TEST.md), [moderation governance](docs/moderation/MODERATION_GOVERNANCE.md) and [policy 1.0](docs/moderation/POLICY-1.0.md), [legal drafts](docs/legal/LEGAL_FRAMEWORK.md), [human-track tracker](docs/human-tracks/STATUS.md), this plan and [TASKS.md](TASKS.md).

Remaining: legal drafts await counsel; human tracks have not started.

## Milestone 1 — Verifiable protocol: complete

Delivered: `packages/protocol` (canonical JSON, SHA-256, Ed25519, payload rules, RFC 9162 Merkle trees, entries, redaction-compatible body hash, blocks, certificates, genesis, governance replay with succession, author and moderation attestations, lineage tags, suppression notices, collections, context releases, partner authorizations, anchor commitments, streaming archive verification, message certificates). `verifiers/python` (standard library only). Deterministic vectors in `tests/protocol-vectors`.

Verification: 32 TypeScript protocol tests; Python verifier 272/272 vector checks and 31 unit tests; tampered archives rejected with the expected issue codes by both implementations.

## Milestone 2 — Application platform: complete (web app delivered separately in `apps/web`)

Delivered: submission intake with consent, private receipts, withdrawal window, appeals; rule-based moderation, duplicate detection, fail-closed decisions, optional Claude classifier; human review queue with signed administrative requests and a different-reviewer rule for appeals; retention rules; HTTP API (Hono) on Workers and Node; SDK; web app and offline reader.

Verification: lifecycle and API tests (withdrawal, review, appeal, rate limits, bot check, strict JSON, replayed admin requests).

## Milestone 3 — Publication engine: complete

Delivered: serialized, crash-safe coordinator (`PREPARED → CERTIFIED → REPLICATED → PUBLISHED`), Witness service (full re-verification, persisted decisions, catch-up, equivocation evidence, epoch seals), block and message certificates.

Verification: tests for quorum loss and resume after a simulated crash, Witness catch-up, conflicting proposals refused with evidence.

## Milestone 4 — Preservation network: implemented, external services simulated

Delivered: Guardian node (pinned genesis, untrusted peers, per-block verification, recovery from alternative sources, availability receipts, read-only mirror), IPFS and Arweave adapters (spending limits), OpenTimestamps stamping, upgrade and Bitcoin header checks, export packages (START_HERE.txt, yearly plain text and JSONL, SHA256SUMS, snapshot manifest, ustar TAR), offline reader.

Simulated: IPFS, Arweave and OpenTimestamps were exercised with mocks and synthetic proofs only. No live calendar, pinning service, wallet or institution was contacted.

## Milestone 5 — Independent governance: implemented

Delivered: governance transitions, acceptance by new keys, epoch sealing, CLI to propose, sign, accept, assemble, verify and import transitions; Cloudflare-independent reference deployment (Node.js, SQLite, filesystem) and Docker packaging; index reconstruction from the archive.

## Milestone 6 — Genesis Test: local simulation passed

`humanity genesis-test run` destroys the original publisher, its database, archive and founder-held keys; recovers from an offline export, an online Guardian and Witness archives; verifies everything; authorizes a successor publisher and moderation operator with 3 of 4 Witnesses; rebuilds the index and API without the original infrastructure; publishes a new message; and confirms replication resumes. All eleven acceptance criteria passed. The Python verifier independently confirmed the post-succession archive.

**This is a local simulation.** Under Specification Section 22.6 it does not count as independent operator validation. A real Genesis Test needs independent Witness operators and an independent recovery team (human track H6).

## Milestone 7 — Release readiness: in progress

Done: deployment configuration for both environments, CI, architecture documentation, [deployment guide](docs/operations/DEPLOYMENT.md), [runbooks](docs/operations/RUNBOOKS.md), [measured benchmarks](docs/operations/BENCHMARKS.md) (100,000 messages: streaming verification 86 s at 136 MiB, search p95 24 ms), known limitations below.

Remaining before any public launch (all require people):

1. Four independent Witness operators and a key ceremony (H1).
2. Legal entity, counsel review of publication terms, privacy, erasure and minors (H2).
3. At least two independent moderation operators and trained reviewers (H3).
4. A first verified institutional deposit (H4).
5. A consented Founding Collection (H5).
6. An independent Genesis Test (H6).
7. Live integration tests against OpenTimestamps calendars, an IPFS node and Arweave (needs operator authorization).
8. External security review of the protocol and services.

## Estimated infrastructure costs

Unchanged from Specification Section 18.2 (planning estimates, not measured): Cloudflare about $5–20/month, independent infrastructure about $20–50/month, automated moderation and archival about $5–30/month. Human moderation labor is budgeted separately from measured cost per review.

## Known limitations

See [TASKS.md](TASKS.md#known-limitations).
