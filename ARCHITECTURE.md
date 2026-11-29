# Architecture

This document describes how HUMANITY is built today. The [specification](docs/specification/SPECIFICATION.md) says what must be built; [PROTOCOL.md](PROTOCOL.md) defines the data formats; this file explains how the code fits together and why. Architecture decisions are recorded in [docs/architecture/adr](docs/architecture/adr).

## 1. The one idea behind the design

The archive must outlive the software, the servers and the people that created it. So the **archive is the source of truth**, and everything else is replaceable:

- Every published message lives in **hash-linked, signed, Witness-certified blocks** that any program following PROTOCOL.md can verify.
- Databases, search indexes, websites and cloud accounts are **derived and disposable**. They can be rebuilt from any verified copy of the archive (`humanity rebuild-index`).
- Authority (who may publish, certify, moderate, suppress) is defined by a **governance chain that starts at the genesis manifest**. It can move to new people without any key held by the founder.

## 2. Components

```
                       ┌───────────────────────── Witnesses (independent operators) ──────────────────────────┐
                       │  verify every block · persist body + decision before signing · never equivocate     │
                       └───────────────▲──────────────────────────────────────────────────┬──────────────────┘
                     proposal + catch-up│                                       signatures │ certificates
┌──────────┐   POST   ┌─────────────────┴───────────────────────────────────────────────────▼──────────────────┐
│ Web app  │─────────▶│ Publisher node                                                                       │
│ (browser)│◀─────────│  HTTP API · submissions · moderation · withdrawal window · serialized coordinator    │
└──────────┘   read   │  archive store (R2 or filesystem) · operational DB (D1 or SQLite) · anchoring       │
                      └──────────────┬──────────────────────────────────────┬───────────────────────────────┘
                                     │ verified pull (any peer)              │ daily commitment
                       ┌─────────────▼─────────────┐               ┌─────────▼─────────┐
                       │ Guardians (anyone)        │               │ OpenTimestamps →  │
                       │ verify · store · mirror · │               │ Bitcoin           │
                       │ export offline packages   │               └───────────────────┘
                       └─────────────┬─────────────┘
                                     │ periodic deposits
                       ┌─────────────▼─────────────┐
                       │ Libraries, archives,      │
                       │ IPFS, Arweave             │
                       └───────────────────────────┘
```

| Role | Who runs it | Holds | Can | Cannot |
| ---- | ----------- | ----- | --- | ------ |
| Publisher | One operator per epoch | publisher key, operational DB | propose blocks | publish without Witness quorum; change history |
| Witness | Independent operators (3 of 4 in production) | witness key, full blocks | certify blocks, approve governance changes | sign two blocks at one height; sign after sealing an epoch |
| Moderation operator | Authorized organizations | moderation key | attest that a message passed the published policy | approve under an unadopted policy |
| Guardian | Anyone | complete or partial archive | verify, mirror, export, help recovery | change anything (no authority) |
| Reader | Anyone, now or in 1,000 years | nothing | read and verify | — |

## 3. Code map

| Path | Purpose | Depends on |
| ---- | ------- | ---------- |
| `packages/protocol` | The single implementation of HMP v1: canonical JSON, hashing, keys, payloads, Merkle trees, blocks, attestations, governance, signed records, lineage, anchors, verification. No platform APIs. | `@noble/hashes`, `@noble/curves`, `@scure/bip39` |
| `verifiers/python` | Independent second implementation of verification, Python standard library only. | — |
| `packages/database` | Portable SQL interface with SQLite and Cloudflare D1 adapters; migrations. | `better-sqlite3` (Node only) |
| `packages/storage` | Content-verified object stores: memory, filesystem, R2, IPFS (Kubo), Arweave (with spending limits). | protocol |
| `packages/moderation` | Rule checks, duplicate detection, fail-closed decision logic, optional Claude classifier. | protocol, `@anthropic-ai/sdk` (optional) |
| `packages/core` | Services: submissions, review, Witness, publication coordinator, archive, read model, OpenTimestamps, anchoring, Guardian sync. | all of the above |
| `packages/server` | Hono HTTP API, including the read-only Guardian mirror. Runs on Workers and Node. | core |
| `packages/sdk` | Browser and CLI client: API calls, payload preparation, family and author keys, signed admin requests. | protocol |
| `apps/api` | Cloudflare Worker: D1, R2, Durable Object coordinator, cron, Turnstile, static assets. | server |
| `apps/web` | React web app. | sdk |
| `apps/reader` | Offline Humanity Reader: one self-contained HTML file. | — |
| `tools/humanity-cli` | `humanity` CLI and the Cloudflare-independent reference deployment (publisher, Witness, Guardian nodes), export, governance, Genesis Test. | core, server |
| `tests/protocol-vectors` | Deterministic vectors every implementation must reproduce. | — |
| `infrastructure` | Docker image and compose file. Cloudflare config lives in `apps/api/wrangler.toml`. | — |

Dependency rule: `protocol` depends on nothing in this repository; nothing in `protocol` may import Cloudflare, Node or browser-only APIs (it uses only Web Crypto and standard JavaScript).

## 4. Life of a message

1. **Browser.** The web app builds the canonical payload with `prepareSubmission` (NFC normalization, validation, optional lineage tag and author signature, computed locally). Family secrets and private keys never leave the device.
2. **Intake** (`SubmissionService.submit`). Checks consent, protocol validity, network, policy and consent versions, clock skew, author signature, bot check, daily-rotating rate limits, exact and near duplicates. Stores the submission privately with a hashed receipt secret.
3. **Moderation** (`moderate`). Rules plus optional classifier. Only clearly low-risk submissions are auto-approved; anything uncertain goes to human review; classifier failure fails closed. Approval produces a signed **moderation attestation**.
4. **Withdrawal window** (72 hours by default). Nothing leaves the operational database. The author can withdraw with the receipt secret; content is then erased.
5. **Block** (`PublicationCoordinator`). After the window, approved messages are assigned to the next block in one atomic batch, the header is built and signed by the publisher. State: `PREPARED`.
6. **Certification.** The proposal goes to every Witness. Each re-verifies everything, stores the block, persists its decision and signs. With quorum: `CERTIFIED`. Without quorum, publication waits; the quorum is never lowered.
7. **Replication.** The block is written to the archive store and the certificate delivered to Witnesses. Each certifying Witness already holds a full copy, so at least three independent copies exist: `REPLICATED`.
8. **Publication.** Derived indexes are updated: `PUBLISHED`. The receipt now says so, and a downloadable message certificate is available.
9. **Afterwards.** Daily anchor commitments go to OpenTimestamps; Guardians pull and verify; export packages and institutional deposits carry copies into the future.

Every step is idempotent and persisted before the next begins, so a crash at any point resumes cleanly (tested in `packages/core/test/lifecycle.test.ts`).

## 5. Trust and failure model

- **Trust root:** the genesis hash, pinned from an independent source. No component accepts a replacement genesis from a peer.
- **Safety:** with 4 Witnesses and quorum 3, two conflicting blocks at the same height would need at least two Witnesses to sign both; each Witness refuses that and keeps evidence. The model tolerates one faulty Witness. It is a witnessed single-publisher ledger, not Byzantine consensus.
- **Liveness:** if quorum or replication is unavailable, publication stops and the archive stays readable.
- **Founder independence:** the founder holds no special key. Succession needs only the existing Witness quorum (demonstrated by `humanity genesis-test run`).
- **Content suppression:** suppression notices and redaction tombstones remove content bytes at a holder without breaking verification, because block bodies commit to entry digests.

The full threat analysis is in [THREAT_MODEL.md](THREAT_MODEL.md).

## 6. Deployments

| | Cloudflare (initial) | Reference (independent) |
| - | - | - |
| API | Worker (`apps/api`) | Node.js (`humanity serve`) |
| Coordinator serialization | Durable Object | single process + DB lease |
| Operational DB | D1 | SQLite |
| Archive store | R2 | filesystem |
| Scheduling | Cron Triggers | timers |
| Bot protection | Turnstile | Turnstile or disabled (development only) |
| Static web app | Workers Static Assets | `serveStatic` |

Both run the same `@humanity/server` app and `@humanity/core` services and produce byte-identical archives.

## 7. What is implemented, simulated, and pending

| Area | Status |
| ---- | ------ |
| Protocol, both verifiers, vectors | Implemented and tested |
| Submission, moderation workflow, withdrawal, appeals | Implemented and tested |
| Witness certification, crash recovery, equivocation refusal | Implemented and tested |
| Governance succession | Implemented and tested |
| Guardian sync, mirror, export, TAR, import, index rebuild | Implemented and tested |
| Local Genesis Test | Implemented; **local simulation only** |
| OpenTimestamps | Implemented; serialization tested with synthetic proofs; **not yet exercised against live calendars** |
| IPFS and Arweave adapters | Implemented; **tested only with mocks**; Arweave uploads need an operator-supplied wallet uploader |
| Cloudflare Worker | Typechecks and bundles; **not deployed** (wrangler needs Node 22+, and no account was used) |
| Docker image | Written; **not built locally** (Docker unavailable on the development machine); built in CI |
| Claude moderation classifier | Implemented; **not called** during tests (no paid API usage) |
| Independent Witnesses, legal review, institutions | **Pending human work** — see [docs/human-tracks/STATUS.md](docs/human-tracks/STATUS.md) |
