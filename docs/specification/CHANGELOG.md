# Specification changelog

## 2.1-draft.10 — 2026-12-03

No protocol rule changed. Requirements were strengthened; none was removed or weakened.

- HIP-0003 and HIP-0004: status Proposed, complete and open for review. HIP-0004 records that no second MLS implementation offers suite 0xF018 yet.
- HIP-0003 Section 7, requirement 3 (new): clients let people block a member; the block stays on the device and is not announced. Requirements 3 to 5 became 4 to 6.
- Proof of work is computed from a SHA-256 state kept up to the nonce instead of re-encoding the event on every attempt; identifiers and vectors are unchanged byte for byte.

## 2.1-draft.9 — 2026-12-03

Post-quantum conversations ([HIP-0004](../hips/hip-0004-post-quantum-signatures-and-messaging.md) Section 4.3). Requirements were strengthened; none was removed or weakened.

- HMP-2 Section 1: conversations use MLS cipher suite 0xF018, `MLS_256_XWING_CHACHA20POLY1305_SHA256_MLDSA65` (X-Wing, ChaCha20-Poly1305, SHA-256, ML-DSA-65), the private-use code point of ts-mls until the IETF assigns one. Suites 1 and 3 are no longer used.
- Section 4.10: `mls_message` gains the field `part` (`null`, or `{ of, index, count }` with 2 to 64 parts); a payload is at most 16384 bytes, and longer MLS messages travel in parts reassembled by SHA-256, with several candidates per index kept against false parts.
- Section 14: `events.json` gains parted messages and invalid parts.
- HIP-0003 Sections 4.1, 8 and 9: the suite, messages in parts, and the open gap: the post-quantum suite is not yet tested against a second MLS implementation, because OpenMLS 0.8.3 has no ML-DSA suite. The OpenMLS interop test keeps suite 3.

## 2.1-draft.8 — 2026-12-03

Composite post-quantum signatures before the first event of the public network ([HIP-0004](../hips/hip-0004-post-quantum-signatures-and-messaging.md), Draft), decided by the operator on 2026-12-03 with the HIP's recommendations: ML-DSA-65, draft MLS code points, separators ending in `2Q`, and X-Wing with the drand lock for letters. Requirements were strengthened; none was removed or weakened. No event exists on the public network, so nothing already published changes meaning.

- HMP-2 Draft 3, Sections 1 and 1.3: every event except `mls_message` is signed with a composite ML-DSA-65 + Ed25519 signature (RFC 10073 `id-MLDSA65-Ed25519-SHA512`), valid only if both components verify; `mls_message` keeps a one-time Ed25519 key. Keys and signatures are told apart by length.
- Section 1.2: `HMP:EVENT:2Q`, `HMP:EVENT_SIG:2Q` and `HMP:KEY_LINK:2Q` replace the retired `HMP:EVENT:2`, `HMP:EVENT_SIG:2` and `HMP:KEY_LINK:2`.
- Section 3.3: events up to 24576 bytes, letters up to 81920, key packages up to 32768 (their MLS KeyPackage up to 16384).
- Section 4.8: creating software MUST describe the letter date as a lock that relies on drand and never promise that a recipient cannot open a letter early.
- Section 4.9: the credential identity begins with the 32-byte `key_id` of the messaging key; contact cards carry that `key_id` (HIP-0003 Section 5, card version 2).
- Section 8.1: `author_id=` lists events by the `key_id` of their author (database migration `0009_hmp2_author_id`).
- Section 14: `composite.json` (new); `events.json` gains composite cases. Reproduced in TypeScript (@noble), Python (FIPS 204 ML-DSA verification written from the standard, no dependencies) and Rust (RustCrypto `ml-dsa`, `ed25519-dalek`).
- SPECIFICATION Section 10: the public network starts only with composite event signatures and a post-quantum MLS suite.

## 2.1-draft.7 — 2026-12-02

The project has one deployment, the production system; the operator decided on 2026-12-02 that it needs no test network. No protocol rule changed, and no requirement was removed or weakened.

- Section 4.1: the official deployment at humanmemoryprotocol.org is the website and the relay of the network `humanity` ([DEPLOYMENT.md](../operations/DEPLOYMENT.md), formerly LAUNCH.md); the app for iOS and Android is listed; sealed letters open in TypeScript and Rust.
- Section 4.2: the public network, phone apps and messaging are no longer listed as outside this version.
- `apps/api/wrangler.toml` describes only the production Worker `humanity`; the preview configuration and the website's preview build are removed.

## 2.1-draft.6 — 2026-12-01

Files in conversations, [HIP-0003](../hips/hip-0003-messaging-over-hmp.md) Section 5.2 (Draft). They travel inside MLS as application messages, so no HMP event, validity rule or vector changed, and no requirement was removed or weakened.

- HIP-0003 Section 5.2 (new): binary parts of up to 10000 bytes, then a JSON header with name, media type, size and SHA-256; at most 32 parts.

## 2.1-draft.5 — 2026-12-01

Several devices per person in [HIP-0003](../hips/hip-0003-messaging-over-hmp.md) Section 5.1 (Draft). No HMP event, validity rule or vector changed, and no requirement was removed or weakened.

- HIP-0003 Section 5.1 (new): the credential is the messaging key followed by a 16-byte device identifier; every device of a person is added; the committer adds new devices and removes retired and abandoned ones; leaving is per person; a copy restored from a backup becomes a new device.
- HIP-0003 Section 7, requirement 1: strengthened. MLS state is never copied to another device or installation, and the messaging key moves between a person's devices only end-to-end encrypted.

## 2.1-draft.4 — 2026-12-01

No rule changed. Sealed letters now open in a second, independent implementation.

- `verifiers/rust` (new): opens the letters of `letters.json` with RustCrypto X-Wing, XChaCha20-Poly1305 and HKDF and with tlock-rs, sharing no code with the TypeScript implementation. CI builds and runs it.
- `letters.json`: one more refusal, a beacon of an earlier round that does not unlock a later letter (`time_locked`).
- HIP-0002 Section 10: the condition for Final is met; the status stays Proposed until the operator's review.

## 2.1-draft.3 — 2026-12-01

Transient messaging kinds of [HIP-0003](../hips/hip-0003-messaging-over-hmp.md) (Draft), carrying MLS as the operator decided in 2.1-draft.1. No requirement was removed or weakened: conversations still never enter the permanent archive, and the new rules only add duties for holders.

- HMP-2 Section 3.7 (new): transient events. Relays MUST NOT serve them after `expires_at` and SHOULD delete them within a day. Guardians MUST NOT keep them, and they MUST NOT appear in manifests, archives, timestamp commitments, `holds` attestations or `/v2/ids`.
- HMP-2 Sections 4.9 and 4.10 (new): `key_package` (MLS KeyPackages, expiring after at most 90 days, role `person` or `bot`) and `mls_message` (MLS messages in mailboxes derived from MLS secrets, signed with a fresh key, expiring after at most 30 days).
- HMP-2 Sections 0, 1, 1.2, 3.1, 8.1, 8.2, 9.1, 11, 12, 14: MLS primitive row, the `HMP:MAILBOX:2` separator, the two kinds, the `mailbox=` query, holder rules, private data, a threat row, the vectors in `events.json` and `messaging.json`.
- The node implements the holder rules: expiry, deletion, mailbox queries, and exclusion from Guardians, manifests, timestamps and archives.

## 2.1-draft.2 — 2026-12-01

The `letter` kind of HIP-0002, implemented. No requirement was removed or weakened beyond what 2.1-draft.1 records.

- HMP-2 Section 4.8 (new): sealed letters, with their validity rules, encryption (X-Wing, XChaCha20-Poly1305, HKDF-SHA256, drand tlock), letter codes and the duties of creating software.
- HMP-2 Sections 1, 1.2, 3.1, 3.3: letter primitives, four `HMP:LETTER*:2` separators, the `letter` kind, a 65536-byte size limit for letters.
- HMP-2 Sections 0, 11, 12, 14: letters described as the only private content of HMP, a threat row, `letters.json`.
- HIP-0002 Section 4 now points to HMP-2 Section 4.8 instead of repeating it. Changes from the proposal: letter codes are 30 characters (150 bits) with an HKDF key instead of 25 characters with scrypt, and a letter has at most 8 slots, so that every letter fits in 65536 bytes.
- HIP-0002 status: Proposed.

## 2.1-draft.1 — 2026-12-01

Decided by the project operator on 2026-12-01 ([HIP-0002](../hips/hip-0002-sealed-letters-and-durable-personal-data.md) Section 2): "this project has only one protocol, and it is HMP, and everything goes through it"; letters "must be in the network and wait for their address", and notes must live in iCloud or Google Drive because a phone "can be broken or lost" (translated from Russian). The operator was told beforehand that encrypted letters in a permanent public archive cannot be deleted and may become readable if the cipher breaks.

### Weakened (approved by the operator)

- Principle 13: sealed letters under HIP-0002 may enter the public archive, end-to-end encrypted, without recipient identifiers and only with the writer's informed consent. This reverses the HIP-0001 removal of sealed messages from the archive.
- Section 9, requirement 3: the same exception for the app.

### Changed

- Section 9: notes are kept encrypted in the person's own cloud; a note can become a letter; a messenger with bots for developers is required (requirement 5). The operator chose MLS (RFC 9420) carried over HMP Relays as short-lived events that never enter the permanent archive, rather than Matrix as a second protocol.
- Section 4.2: sealed letters listed as pending HIP-0002.
- HMP-2 Sections 0 and 11: forward references to HIP-0002. Letters stay invalid HMP events until HIP-0002 is implemented with test vectors in two implementations.

## 2.0 — 2026-11-30

SPECIFICATION.md rewritten for HMP 2, as decided by the project operator on 2026-11-30 ("nobody will maintain HMP 1, because HMP 2 replaces it completely"; HIP-0001 Sections 2 and 5 list every removed or weakened requirement). Version 1.3 is preserved at the git tag `hmp1-final`.

### Changed

- Sections 1–3: directive, philosophy and principles restated for a permissionless protocol; new principles 5–7, 12–15 (no owner, permissionless participation, no central account, no obligation to store, no private data, counts are not trust, claimed time is not proof); principle 22 weakens the institutional requirement from MUST to SHOULD.
- Sections 4–14: scope, client requirements (homepage headings kept verbatim from version 1.3 Section 5.3; publishing safeguards), node requirements, the official deployment, planned applications, security, privacy, testing and honesty, independence, change process.

### Removed (approved by the operator, HIP-0001 Section 5)

- All HMP 1 sections: blocks and finality, Witness quorum, governance epochs, publisher succession, central moderation pipeline and moderation governance, sealed family messages in the archive, enrollment, receipts, partners, deposits, the Genesis Test of HMP 1 (replaced by the Independence Test), legal entity and funding tracks.

## 2.0-draft.3 — 2026-11-30

Clarifications found while implementing the HMP 2 node. No requirement was removed or weakened.

- HMP-2 Section 8.1: list responses carry `next` and `more`; cursor semantics; lists omit withheld events; `kinds` filter; `/v2/timestamps` list and the proof response shape.

## 2.0-draft.2 — 2026-11-30

Clarifications found while implementing HMP 2 twice (TypeScript and Python). No requirement was removed or weakened.

- HMP-2 Section 3.6 and 4.3: the `new_key_sig` of a key rotation is part of validity; `new_key` differs from `author`.
- Section 4.1: an origin object with both fields `null` is invalid (use `null`).
- Section 4.3: with several compromise rotations the earliest time applies; rotation events are not flagged.
- Section 4.4: the root of an empty set is `SHA256("")`.
- Section 4.7: local `http` endpoints are valid on every network except `humanity`.
- Section 9: tombstone reasons, optional `timestamps/{root}.ids`, byte-exact JCS for archive files, the completeness and interpretation reports and the error codes.
- Section 14: the vector files and their status.

## 2.0-draft.1 — 2026-11-30

Decided by the project operator on 2026-11-30: HUMANITY follows a permissionless direction, "as simple as Bitcoin", without foundations, governance bodies or dependence on jurisdictions, and "nobody will maintain HMP 1, because HMP 2 replaces it completely" (translated from Russian). The decision, its rationale and every removed or weakened requirement are recorded in [HIP-0001](../hips/hip-0001-permissionless-memory-protocol.md) Sections 2 and 5.

### Added

- [HMP-2.md](HMP-2.md), Draft 1: self-signed events (`memory`, `retraction`, `key_rotation`, `manifest`, `attestation`, `filter_list`, `peer_hint`), proof of work against spam, author chains, segments for partial copies, OpenTimestamps time proofs, Relay interface, archive layout and verification, client safeguards, threat table. Not implemented; test vectors pending.
- [docs/hips](../hips/README.md): the Humanity Improvement Proposal process.

### Superseded (approved by the operator, HIP-0001 Section 5)

- Sections 8–13 (single chain, publication and finality, Witness quorum, governance), Section 14 and 48 (central moderation), Section 47 (sealed family messages in the archive), Section 49 (enrollment) and `PROTOCOL.md` (HMP 1).
- Principles 18 and 25 replaced, principle 28 moved to the author's device, principle 30 weakened from MUST to SHOULD.

These sections remain in the text until HMP 2 is implemented and the specification is rewritten; where they conflict with HMP-2.md, HMP-2.md governs new work.

## 1.3 — 2026-11-29

Requested by the project operator on 2026-11-29: prepare the complete infrastructure for inviting Witnesses and Guardians, with full documentation and an easy programmatic way to join (translated from Russian). This version only adds requirements; nothing was removed or weakened.

### Added

- Section 49 — Participant enrollment: self-signed Witness candidacies, Guardian announcements and availability receipts (`PROTOCOL.md` Section 8.1, new separator `HMP:ENROLLMENT:1`; `HMP:AVAILABILITY:1` now has a defined format), replay and freshness rules, Witness admission through governance transitions only, use of authorized Witnesses' candidacy endpoints as untrusted transport, receipt comparison for dashboards, enrollment API and participant documentation.
- API section: enrollment endpoints.

## 1.2 — 2026-11-29

Requested and approved by the project operator on 2026-11-29: "the model strictly filters only content prohibited by law, offers to keep sensitive content not publicly but as a family message, lets everything else through; at this stage there will be no moderation" (translated from Russian). Two items below relax earlier requirements and are recorded here with that approval.

### Added

- Section 47 — Sealed family messages: text encrypted on the author's device with a per-message key derived from the family key (HKDF-SHA256, AES-256-GCM), verifiable without the key; `PROTOCOL.md` Section 3.5, payload field `sealed`, separator `HMP:FAMILY_SEAL:1`.
- Section 48 — Interim automated legal-only moderation under moderation policy 2.0, with fail-closed operation, no retention of refused text, disclosure on the status page and an exit path.

### Changed (relaxations approved by the operator)

- Section 4 (not implemented in the MVP): "Private encrypted capsules" now excludes sealed family messages.
- Section 14.3: during the Section 48 stage, uncertain submissions are not routed to human reviewers and appeals are not offered.

### Changed

- Section 34.1 and 34.4: lineage capsules may be sealed; losing the key makes a sealed message unreadable forever.

## 1.1.1 — 2026-11-29

Clarifications found while implementing the protocol twice. No requirement was removed or weakened.

- Section 5.4: minimum length counted in code points.
- Section 8.11: PROTOCOL.md is the authoritative separator registry; `HMP:GOVERNANCE:1` is the transition hash.
- Section 9.1: production rule `n ≥ 3f + 1`, quorum `≥ 2f + 1`.
- Section 37.3: moderation signature input defined as a JCS object (PROTOCOL.md 4.2).
- Section 37.4: `policy_digest` is the SHA-256 of `/governance/policies/{version}.txt`.

## 1.1 — 2026-11-29

Strengthens version 1.0. No baseline requirement was removed, postponed, or weakened.

### Added

- Section 34 — Lineage capsules: family keys, PBKDF2-derived lineage tags, offline lookup, printable family key sheet.
- Section 35 — Optional author keys, author attestations, factual provenance labels, no reputation system.
- Section 36 — Withdrawal window, three removal layers, signed suppression notices, redaction tombstones, legal framework drafts, Guardian protection.
- Section 37 — Moderation as a governed protocol role: authorized operators, signed moderation attestations, policy versioning, appeals, measured capacity and cost, reviewer wellbeing, protection against capture.
- Section 38 — Era Context Archive explaining our era to future readers.
- Section 39 — Self-contained offline Humanity Reader and plain-text fallback.
- Section 40 — Scheduled, verified institutional deposits.
- Section 41 — Consented Founding Collection and signed collection manifests.
- Section 42 — Performance budgets, progressive enhancement, partner-assisted and transcribed submissions.
- Section 43 — Read-only Preservation Mode, fund separation, endowment, cost transparency.
- Section 44 — Human-dependent tracks starting at Milestone 0.
- Section 45 — Extended preservation metrics.
- Section 8.11 — Domain separator registry.
- Document conventions (RFC 2119 key words, English-only repository).

### Changed

- Section 3 — Non-negotiable principles 25–30.
- Section 4.1 — Version 1.1 MVP functionality.
- Sections 5.4 and 5.5 — Optional fields, age confirmation, `transcribed` authorship, withdrawal states, closing experience.
- Section 7 — Repository structure: reader, lineage, Python verifier, context, collections, additional docs.
- Section 8.3 — Payload fields `context_note`, `lineage`, `author_key`, `moderation_policy_version`.
- Section 8.7 — Block body is a list of entries; `body_hash` commits to entry digests so that redacted content does not break verification.
- Section 9.3 — `WITHDRAWAL_WINDOW` and `WITHDRAWN` states.
- Section 13.2 — Governance epochs also authorize moderation operators, policies, suppression signers, curators, context editors, and partners.
- Sections 14, 16, 18.2, 22.6, 24, 25, 28, 30–33 — Corresponding extensions; Agents 11–13 added.
- Former Section 34 (Final Execution Directive) renumbered to Section 46 and extended.

## 1.0

Initial master specification.
