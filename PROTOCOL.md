# Humanity Memory Protocol (HMP) — Version 1

**Status:** Superseded on 2026-11-30 by HMP 2 ([docs/specification/HMP-2.md](docs/specification/HMP-2.md), [HIP-0001](docs/hips/hip-0001-permissionless-memory-protocol.md)). Describes the code currently in this repository until the HMP 2 implementation replaces it; not maintained further.

This document is the authoritative definition of HMP version 1 data formats and verification rules. The TypeScript reference implementation lives in `packages/protocol`; an independent Python verifier lives in `verifiers/python`. Both must reproduce the test vectors in `tests/protocol-vectors`.

The key words MUST, MUST NOT, SHOULD and MAY are used as described in RFC 2119 and RFC 8174.

---

## 1. Primitives

| Purpose | Algorithm | Reference |
| ------- | --------- | --------- |
| Text encoding | UTF-8, Unicode scalar values only | RFC 3629 |
| Canonical JSON | JCS, HMP integer profile (Section 2) | RFC 8785 |
| Hash | SHA-256 | FIPS 180-4 |
| Signatures | Ed25519, strict verification (Section 1.3) | RFC 8032 |
| Merkle tree | Certificate Transparency construction | RFC 9162 Section 2.1 |
| Key derivation (lineage) | PBKDF2-HMAC-SHA256 | RFC 8018 |
| Binary text encoding | base64url without padding for keys and signatures; lowercase hex for digests | RFC 4648 |
| Timestamps | RFC 3339 UTC, exactly `YYYY-MM-DDTHH:MM:SSZ` | RFC 3339 |
| Mnemonic words (family keys) | BIP-39 English wordlist (MIT license) | BIP-39 |

### 1.1 Domain separation

Every hash and signature input that is not a raw Merkle node is domain-separated:

```
domain_input(SEP, data) = UTF8(SEP) || 0x00 || data
domain_hash(SEP, data)  = SHA256(domain_input(SEP, data))
object_hash(SEP, value) = HEX(domain_hash(SEP, JCS(value)))
```

### 1.2 Domain separator registry

| Separator | Used for |
| --------- | -------- |
| `HMP:MESSAGE:1` | Message identifier |
| `HMP:ENTRY:1` | Block entry digest |
| `HMP:BODY:1` | Block body hash |
| `HMP:BLOCK:1` | Block identifier (block hash) |
| `HMP:PUBLISHER_SIG:1` | Publisher signature over block hash bytes |
| `HMP:WITNESS_SIG:1` | Witness signature over block hash bytes |
| `HMP:AUTHOR:1` | Author signature over message identifier bytes |
| `HMP:MODERATION:1` | Moderation attestation signature |
| `HMP:LINEAGE:1` | Lineage tag salt |
| `HMP:SUPPRESSION:1` | Suppression notice signature |
| `HMP:COLLECTION:1` | Collection manifest signature |
| `HMP:CONTEXT:1` | Era Context Archive release signature |
| `HMP:GENESIS:1` | Genesis manifest hash |
| `HMP:GOVERNANCE:1` | Governance transition hash |
| `HMP:GOVERNANCE_SIG:1` | Witness approval of a transition |
| `HMP:ACCEPTANCE:1` | Acceptance of a transition by a newly authorized key |
| `HMP:EPOCH_SEAL:1` | Witness epoch seal |
| `HMP:ANCHOR:1` | Daily anchor commitment digest |
| `HMP:KEY_ID:1` | Key identifier |
| `HMP:SNAPSHOT:1` | Archive snapshot manifest |
| `HMP:AVAILABILITY:1` | Guardian availability receipt (Section 8.1) |
| `HMP:PARTNER:1` | Partner authorization |
| `HMP:SUPPRESSION_RETRACTION:1` | Retraction of a suppression notice |
| `HMP:KEY_COMPROMISE:1` | Key compromise notice (Witness quorum) |
| `HMP:FAMILY_SEAL:1` | HKDF salt prefix for sealed family messages (Section 3.5) |
| `HMP:ENROLLMENT:1` | Witness candidacy and Guardian announcement (Section 8.1) |

A separator MUST NOT be reused for a different purpose. A new purpose or a changed format requires a new separator (for example `HMP:MESSAGE:2`).

### 1.3 Keys

- An Ed25519 secret key is the 32-byte seed. Public keys are 32 bytes. Both are written in base64url without padding (43 characters).
- Public keys MUST be canonical encodings of points that are not of small order.
- `key_id = HEX(domain_hash("HMP:KEY_ID:1", public_key_bytes))`.
- `sign(SEP, data) = Ed25519.Sign(secret, domain_input(SEP, data))`, written as base64url (86 characters).
- Verification is strict: public keys and `R` MUST be canonical point encodings, `S` MUST be less than the group order L, public keys of small order are rejected, and the cofactored equation `[8][S]B = [8]R + [8][k]A` of RFC 8032 Section 5.1.7 is checked. Every implementation MUST use this exact rule so that all verifiers accept and reject the same signatures.

---

## 2. Canonical JSON

HMP uses RFC 8785 restricted to a profile that is trivial to reproduce in any language:

1. Numbers MUST be integers with absolute value at most 2^53 − 1. Fractions, exponents and `-0` are invalid. Integers serialize as plain decimal.
2. Strings MUST contain only Unicode scalar values. Serialization escapes `"` and `\` with a backslash, uses `\b \t \n \f \r` for those control characters, `\u00XX` (lowercase hex) for other characters below U+0020, and writes every other character literally as UTF-8.
3. Object members are sorted by key, comparing keys as sequences of UTF-16 code units.
4. No insignificant whitespace.

Parsers of protocol objects MUST reject duplicate keys, invalid UTF-8, unpaired surrogates (including escaped ones), non-integer numbers and trailing data.

Implementations MUST NOT rely on a language's default JSON serializer as the canonicalization. Vectors: `tests/protocol-vectors/jcs.json`.

---

## 3. Message payload

### 3.1 Fields

All fields are REQUIRED; optional information is expressed with `null`. Unknown fields are invalid.

| Field | Type | Rule |
| ----- | ---- | ---- |
| `protocol` | string | `"HMP"` |
| `version` | integer | `1` |
| `type` | string | `"message"` |
| `network_id` | string | `^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$` |
| `nonce` | string | 32 lowercase hex characters from a CSPRNG |
| `created_at` | string | RFC 3339 UTC timestamp, a real calendar time |
| `language` | string | BCP 47 tag, at most 35 characters, `^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$` |
| `author.display_name` | string or null | `null` iff `identity_type` is `anonymous`; otherwise single-line text, 1–64 code points |
| `author.identity_type` | string | `anonymous`, `pseudonym`, `self_declared_name` |
| `author.authorship` | string | `human`, `ai_assisted`, `undisclosed`, `transcribed` |
| `origin.country` | string or null | ISO 3166-1 alpha-2, uppercase |
| `origin.region` | string or null | Single-line text, 1–100 code points |
| `recipient.type` | string | `next_generation`, `future_year`, `all_future_generations` |
| `recipient.year` | integer or null | Required for `future_year`, greater than the year of `created_at`, at most 99999; otherwise `null` |
| `category` | string | One of the twelve categories in Section 3.3 |
| `content` | string or null | Multiline text, 20–2000 code points, at most 8192 UTF-8 bytes; `null` iff `sealed` is not `null` |
| `context_note` | string or null | Multiline text, 1–500 code points; MUST be `null` when `sealed` is not `null` |
| `sealed` | object or null | Sealed family message, Section 3.5; when present, `lineage` MUST NOT be `null` |
| `lineage` | object or null | Section 6 |
| `author_key` | object or null | `{"algorithm": "ed25519", "public_key": <base64url>}` |
| `assisted_by` | object or null | `{"partner_key_id": <key_id>}` of the partner that helped record the message; REQUIRED when `authorship` is `transcribed` |
| `consent_version` | string | `^[0-9]+\.[0-9]+(\.[0-9]+)?$` |
| `moderation_policy_version` | string | Same pattern; the policy the message was approved under |

### 3.2 Text rules

All text fields MUST be NFC-normalized, MUST NOT begin or end with whitespace, and MUST NOT contain:

- Multiline fields: U+0000–U+0009, U+000B–U+001F, U+007F–U+009F, U+FDD0–U+FDEF, U+FFFE, U+FFFF. (Line feed U+000A is the only allowed control character.)
- Single-line fields: U+0000–U+001F, U+007F–U+009F, U+2028, U+2029.

Submission software normalizes user input once (CRLF and CR to LF, NFC, trim). Verifiers MUST NOT normalize archived text; they check it.

### 3.3 Categories

`personal_memories`, `life_lessons`, `love_and_family`, `hopes_for_the_future`, `warnings`, `philosophy`, `culture_and_traditions`, `scientific_knowledge`, `everyday_life`, `historical_observations`, `questions_for_future_generations`, `other`.

### 3.4 Message identifier

```
message_id = object_hash("HMP:MESSAGE:1", payload)
```

The identifier is not part of the payload. Vectors: `tests/protocol-vectors/messages.json`.

### 3.5 Sealed family messages

A sealed message carries its text encrypted so that only holders of the family key (Section 6) can read it. Everything else in the payload stays public.

```
seal_key   = HKDF-SHA256(IKM = family_secret (16 bytes),
                         salt = UTF8("HMP:FAMILY_SEAL:1") || 0x00 || UTF8(network_id),
                         info = the 16 bytes of the payload nonce,
                         L = 32)                                       (RFC 5869)
plaintext  = JCS({"content": content, "context_note": context_note})  (Section 2)
ciphertext = AES-256-GCM(key = seal_key, iv = 12 random bytes, aad = empty, plaintext) || 16-byte tag   (NIST SP 800-38D)
```

Payload field: `{"scheme": "hkdf-sha256-aes256gcm-v1", "iv": base64url(12 bytes), "ciphertext": base64url(17 to 12304 bytes)}`.

- The decrypted plaintext MUST be exactly the JCS encoding of an object with the keys `content` and `context_note`, which obey the same rules as the public fields (Section 3.1 and 3.2). Plaintext is at most 12288 bytes.
- The seal key is unique per message because the nonce is. Revealing one message's seal key reveals only that message, never the family secret or another message.
- Archive verifiers check the structure of `sealed` but cannot and need not decrypt it: `message_id`, entry digests, Merkle proofs and certificates cover the ciphertext.
- Readers with the family key derive the lineage tag, find the family's messages, derive each seal key and decrypt locally.
- Nothing in this scheme is promised to stay confidential for centuries. Future readers are warned that sealed text may become readable to anyone if AES-256 or HKDF-SHA256 is ever broken.

Vectors: `tests/protocol-vectors/seal.json` and the sealed entry in `messages.json`.

---

## 4. Attestations

### 4.1 Author attestation

If `author_key` is not null, the entry MUST carry

```
author_signature = sign("HMP:AUTHOR:1", message_id_bytes)
```

made with the author's key. If `author_key` is null, `author_signature` MUST be null.

### 4.2 Moderation attestation

```
{
  "operator_key_id": key_id,
  "policy_version": "1.0",
  "policy_digest": sha256-hex,
  "review_type": "automated" | "human" | "automated_and_human",
  "decided_on": "YYYY-MM-DD",
  "signature": base64url
}
```

`signature = sign("HMP:MODERATION:1", JCS({message_id, operator_key_id, policy_version, policy_digest, review_type, decided_on}))`.

It is valid only if the operator key and the `(policy_version, policy_digest)` pair are authorized in the epoch of the block, and `policy_version` equals the payload's `moderation_policy_version`.

`policy_digest` is the plain (not domain-separated) SHA-256, in lowercase hex, of the exact bytes of the archived policy file `/governance/policies/{policy_version}.txt`.

---

## 5. Blocks

### 5.1 Entries

```
entry = { "message_id", "payload", "author_signature", "moderation" }
entry_digest = object_hash("HMP:ENTRY:1", entry)
```

A holder that removes content keeps a redaction tombstone in the entry's position:

```
{ "type": "redaction_tombstone", "message_id", "entry_digest", "notice_id": 32-hex or null }
```

### 5.2 Body

```
{ "protocol": "HMP", "version": 1, "type": "message_block_body", "entries": [entry or tombstone, ...] }
body_hash = object_hash("HMP:BODY:1", [entry_digest_1, ..., entry_digest_n])
```

### 5.3 Header

| Field | Rule |
| ----- | ---- |
| `protocol`, `version`, `type` | `"HMP"`, `1`, `"message_block"` |
| `network_id` | Genesis network identifier |
| `height` | Integer ≥ 1; the first block has height 1 |
| `epoch` | Governance epoch that produced the block |
| `previous_block_hash` | Hash of block `height − 1`; for height 1, the genesis hash |
| `created_at` | RFC 3339 UTC |
| `message_count` | 1–1000, equals the number of entries |
| `first_message_sequence`, `last_message_sequence` | Global message sequence numbers, starting at 1, continuous across blocks |
| `merkle_root` | RFC 9162 root over the entries' message identifiers in order |
| `body_hash` | Section 5.2 |
| `publisher_key_id` | Key identifier of the epoch's publisher |
| `hash_algorithm`, `signature_algorithm` | `"sha256"`, `"ed25519"` |

```
block_hash = object_hash("HMP:BLOCK:1", header)
```

Empty blocks are not allowed. The canonical payload bytes of all entries together MUST NOT exceed 8 MiB.

### 5.4 Block certificate

```
{
  "protocol": "HMP", "version": 1, "type": "block_certificate",
  "network_id", "epoch", "height", "block_hash",
  "publisher_signature": { "key_id", "signature" },
  "witness_signatures": [ { "key_id", "signature" }, ... ]
}
```

- `publisher_signature.signature = sign("HMP:PUBLISHER_SIG:1", block_hash_bytes)` by the epoch's publisher.
- Each witness signature is `sign("HMP:WITNESS_SIG:1", block_hash_bytes)`.
- A block is **certified** when signatures from at least `witness_quorum` distinct witness keys of its epoch are valid. Duplicates and unknown keys are ignored.

### 5.5 Merkle trees

RFC 9162 Section 2.1 with:

```
leaf_hash(id)       = SHA256(0x00 || id_bytes)
node_hash(l, r)     = SHA256(0x01 || l || r)
MTH([])             = SHA256("")
MTH([d])            = leaf_hash(d)
MTH(D[n]), n > 1    = node_hash(MTH(D[0:k]), MTH(D[k:n])), k = largest power of two < n
```

Inclusion proofs are `{ "leaf_index", "tree_size", "path": [hex, ...] }` and are verified with the algorithm of RFC 9162 Section 2.1.3.2. Verifiers MUST check that `tree_size` equals the block's `message_count`, and MUST reject paths longer than 64 elements. Vectors: `tests/protocol-vectors/merkle.json`.

---

## 6. Lineage capsules

```
family_secret = 16 random bytes
lineage_tag   = HEX(PBKDF2-HMAC-SHA256(password = family_secret,
                                       salt = UTF8("HMP:LINEAGE:1") || 0x00 || UTF8(network_id),
                                       iterations = 600000, dkLen = 32))
```

Payload field: `{"scheme": "pbkdf2-sha256-v1", "iterations": 600000, "tag": lineage_tag, "public_label": text or null}`.

The family secret is written for humans as the 12-word BIP-39 English mnemonic of the 16 bytes (with its checksum) and as 32 hex characters in groups of four. User-chosen phrases are not accepted. Vectors: `tests/protocol-vectors/lineage.json`.

---

## 7. Genesis and governance

### 7.1 Epoch configuration

```
{
  "epoch": integer ≥ 1,
  "publisher_key": public key,
  "witness_keys": [public key, ...],          // distinct, publisher not included
  "witness_quorum": integer,                  // strict majority when more than one witness
  "moderation_operator_keys": [public key, ...],
  "moderation_policies": [ { "version", "digest" }, ... ],
  "suppression_signer_keys": [public key, ...],
  "suppression_threshold": integer,
  "curator_keys": [...], "context_editor_keys": [...], "partner_approver_keys": [...]
}
```

### 7.2 Genesis manifest

Fields: `protocol`, `version`, `type` (`"genesis_manifest"`), `network_id`, `mission`, `encoding_rules`, `created_at`, `protocol_specification_digest`, `source_release_digest`, `limits` (`max_messages_per_block`, `max_block_message_bytes`), `initial_epoch` (epoch 1), `governance_rules`.

```
genesis_hash = object_hash("HMP:GENESIS:1", manifest)
```

The genesis hash is the trust root. Clients MUST pin it from an independent source and MUST NOT accept a replacement served by a peer.

### 7.3 Governance transitions

```
transition = {
  "protocol": "HMP", "version": 1, "type": "governance_transition", "network_id",
  "from_epoch": e, "to_epoch": e + 1,
  "previous_transition_hash": genesis hash for the first transition, else the previous transition hash,
  "last_finalized_block_hash": hash of the last block of epoch e (genesis hash if none),
  "last_finalized_height": its height (0 if none),
  "new_config": epoch configuration with "epoch" = e + 1,
  "reason": non-empty text, "created_at": RFC 3339 UTC
}
transition_hash = object_hash("HMP:GOVERNANCE:1", transition)
```

A transition certificate `{ transition, witness_signatures, acceptance_signatures }` is valid when:

1. `witness_signatures` contain at least the quorum of epoch e's witness keys signing `sign("HMP:GOVERNANCE_SIG:1", transition_hash_bytes)`.
2. Every witness key in the new configuration that was not in epoch e, and the new publisher key if it changed, signs `sign("HMP:ACCEPTANCE:1", transition_hash_bytes)`.
3. The epoch numbers are consecutive, the chain of `previous_transition_hash` values is unbroken, and the new configuration is valid.

Epoch e covers heights from its start height up to `last_finalized_height`. Epoch e + 1 starts at `last_finalized_height + 1`, and its first block MUST reference `last_finalized_block_hash`. The original publisher key is not needed for any of this.

Production guidance: with `n` Witnesses tolerating `f` faulty ones, use `n ≥ 3f + 1` and `witness_quorum ≥ 2f + 1` (for example 3 of 4). The protocol enforces only a strict majority so that small development networks remain valid.

### 7.4 Epoch seals

Before signing a transition, a witness persists an epoch seal `{network_id, epoch, last_height, last_block_hash}` and afterwards refuses any further block proposal for that epoch. A witness MUST NOT seal an epoch at a height lower than a block it has already signed in that epoch.

---

## 8. Signed records

Suppression notices, collection manifests, context releases and partner authorizations are `{ "record": {...}, "signatures": [ { "key_id", "signature" } ] }` with `signature = sign(SEP, JCS(record))`, using the separators in Section 1.2. Validity requires signatures from keys authorized for that purpose in the current epoch, at the configured threshold (suppression) or at least one (others).

A **suppression retraction** `{protocol, version, type: "suppression_retraction", network_id, notice_id, reason_code, issued_at, epoch}` withdraws a notice; it needs the same signer threshold, using `HMP:SUPPRESSION_RETRACTION:1`.

A **key compromise notice** `{protocol, version, type: "key_compromise_notice", network_id, key_id, role, compromised_since, issued_at, epoch}` is signed by the Witness quorum of the current epoch with `HMP:KEY_COMPROMISE:1`. It changes no history; verifiers and interfaces use it to flag objects signed with that key after `compromised_since`, and governance replaces the key.

Suppression notices never change history. They tell holders which content the issuing authority asks them not to distribute; each holder decides under its own policy. See `tests/protocol-vectors/suppression.json`.

### 8.1 Participant enrollment records

Enrollment records let independent operators offer to serve a network (Specification Section 49). They are `{ "record": {...}, "signatures": [ { "key_id", "signature" } ] }` with **exactly one** signature, made by the record's own `public_key`, over `JCS(record)`: `HMP:AVAILABILITY:1` for availability receipts and `HMP:ENROLLMENT:1` for the other two types. `key_id` MUST equal the key identifier of `public_key`. The signature proves possession of the key and nothing else; enrollment never grants authority.

Common rules: exact field sets (unknown or missing fields are invalid), `protocol` `"HMP"`, `version` 1, a valid `network_id`, a valid Ed25519 `public_key`, RFC 3339 UTC timestamps. Text fields follow the single-line text rules of Section 3.2 (NFC, no control characters, trimmed) with the code-point limits given below. An **endpoint URL** is at most 300 characters and matches

```
^(?:https://[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|http://(?:localhost|127\.0\.0\.1))(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*$
```

(no query, fragment or credentials; plain `http` only for local development).

**Witness candidacy**

```
{
  "protocol": "HMP", "version": 1, "type": "witness_candidacy", "network_id",
  "public_key",                          // the candidate's Witness key
  "endpoint",                            // endpoint URL serving /v1/witness/*
  "operator": {
    "name": text 1..100 | null,
    "organization_type": "university" | "library_or_archive" | "nonprofit" | "technical_organization"
                       | "company" | "public_institution" | "individual" | "other",
    "jurisdiction": ISO 3166-1 alpha-2, upper case,
    "infrastructure_provider": text 1..100
  },
  "fingerprint_urls": [endpoint URL, ...],   // 0..5, distinct: where the operator published key_id
  "contact": text 1..200 | null,
  "conflicts": text 1..1000,             // "none" when there are none
  "status": "active" | "withdrawn",
  "created_at"
}
```

**Guardian announcement**

```
{
  "protocol": "HMP", "version": 1, "type": "guardian_announcement", "network_id",
  "public_key",
  "kind": "full" | "mirror" | "offline",
  "endpoint": endpoint URL | null,       // MUST be null when kind is "offline"
  "label": text 1..64 | null,
  "region": text 1..100 | null,          // coarse, chosen by the operator
  "status": "active" | "withdrawn",
  "created_at"
}
```

**Availability receipt**

```
{
  "protocol": "HMP", "version": 1, "type": "availability_receipt", "network_id",
  "public_key",
  "head_height": integer ≥ 0,            // highest height held and verified from genesis
  "head_hash": hex,                      // block hash at head_height, or the genesis hash at 0
  "complete": boolean,                   // false when tombstones replace some content
  "checked_at"
}
```

Receivers keep only the newest record per key and refuse older ones. A receipt is evidence of a claim: a node compares `head_hash` with the block it holds at `head_height` and reports the result. See `tests/protocol-vectors/enrollment.json`.

---

## 9. Anchoring

```
commitment = {
  "protocol": "HMP", "version": 1, "type": "anchor_commitment",
  "network_id", "date": "YYYY-MM-DD",
  "block_hashes": [certified block hashes, in order],
  "merkle_root": RFC 9162 root over block_hashes (leaf = SHA256(0x00 || block_hash_bytes))
}
anchor_digest = domain_hash("HMP:ANCHOR:1", JCS(commitment))
```

The 32-byte `anchor_digest` is timestamped with OpenTimestamps. The resulting `.ots` file is stored next to the commitment. A Bitcoin timestamp proves only that the commitment existed no later than the attested block time.

---

## 10. Message certificates

A message certificate contains everything needed to verify a message offline:

```
{
  "protocol": "HMP", "version": 1, "type": "message_certificate", "network_id",
  "genesis": genesis manifest,
  "governance_transitions": [transition certificates up to the block's epoch],
  "entry": block entry,
  "block_header": header, "block_certificate": certificate,
  "inclusion_proof": { "leaf_index", "tree_size", "path" },
  "anchor": null or { "commitment", "inclusion_proof", "ots_proof": base64 or null, "status" },
  "verification_instructions": text
}
```

Verification: pin the genesis hash from an independent source; replay governance; check the entry (payload rules, identifier, author and moderation attestations); check the block certificate under the block's epoch; check the inclusion proof against `merkle_root` with `tree_size = message_count`; if present, check the block's inclusion in the anchor commitment and verify the `.ots` proof with OpenTimestamps software.

---

## 11. Archive verification

A verifier processes blocks in height order and MUST check, for every block:

1. Header shape, network, algorithms, ranges.
2. `height` is the previous height + 1; `previous_block_hash` is the previous block hash (genesis hash for height 1).
3. `first_message_sequence` is the previous `last_message_sequence` + 1.
4. The epoch covering the height exists; at an epoch start, `previous_block_hash` equals the transition's `last_finalized_block_hash`.
5. Publisher signature and witness quorum under that epoch.
6. For each entry: payload validity, network, identifier, attestations; for each tombstone, well-formed digests.
7. `body_hash` and `merkle_root`; no duplicate message identifiers within a block.
8. `created_at` of the block is not earlier than that of the preceding block, and no message `created_at` is later than its block's `created_at`.

A tombstone is not a verification failure; verifiers report the message as "content unavailable at this source".

Issue codes used by the reference implementations include `height_gap`, `chain_break`, `sequence_gap`, `epoch_boundary`, `epoch_mismatch`, `publisher_unauthorized`, `publisher_signature`, `witness_quorum`, `certificate_mismatch`, `payload_invalid`, `message_id_mismatch`, `author_signature`, `moderation_attestation`, `body_hash_mismatch`, `merkle_root_mismatch`, `duplicate_message`, `count_mismatch`, `timestamp_regression`, `message_after_block`.

---

## 12. Archive layout

```
/genesis/genesis.json
/governance/{epoch}/transition.json      (epochs 2, 3, ... — one immutable file per transition)
/governance/policies/{version}.txt
/blocks/{height:012}/{block_hash}/header.json
/blocks/{height:012}/{block_hash}/body.json
/blocks/{height:012}/{block_hash}/certificate.json
/anchors/{date}/commitment.json
/anchors/{date}/proof.ots
/suppressions/{notice_id}.json
/collections/{collection_id}.json
/context/{release}/...
/snapshots/{snapshot_hash}/manifest.json
```

Storage locations (IPFS CIDs, Arweave transaction identifiers, URLs) are separate, replaceable metadata and never part of any hashed protocol object.

---

## 13. Versioning and cryptographic agility

New algorithms are introduced as new protocol versions with new separators. Historical objects keep their original bytes, hashes and signatures forever. A later version may add new commitments over historical archives (for example a new hash over a complete snapshot); it never rewrites them.
