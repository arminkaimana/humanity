# Humanity Memory Protocol (HMP) — Version 2

**Status:** Draft 3 (2026-12-03): composite post-quantum signatures of HIP-0004 (Draft), before the first event of the public network. Draft 2 (2026-11-30) added the `letter` kind of HIP-0002 and the transient messaging kinds of HIP-0003 (2026-12-01; HIP-0003 is a Draft). Adopted by the project operator to replace HMP 1 completely ([HIP-0001](../hips/hip-0001-permissionless-memory-protocol.md)). Sections 1–7 and 9 (events, kinds, sets, segments, time, archives) are implemented in `packages/protocol/src/v2` and independently in `verifiers/python/hmp2_verify.py`, and both reproduce `tests/protocol-vectors/v2/`. Sections 8 and 10 are implemented by the node (`packages/core`, `packages/server`, `humanity node`) and by the website and CLI. Not audited.

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as described in RFC 2119 and RFC 8174.

---

## 0. Design in one page

HMP 2 is a protocol for public messages to the future that anyone can create, verify, copy and recover. It has no owner, no account system, no central publisher and no voting body.

- **A memory is a self-signed event.** Its author creates it on their own device, signs it with their own key, and gives it to whoever will carry it. Its identifier is the hash of its content. Any program can check it without asking anyone.
- **There is no global chain.** Two people writing at the same moment in different countries do not need to agree on who was first. Events exist independently; a collection of events is a set, not a sequence.
- **Time is proven outside the network.** The `created_at` of an event is the author's claim. Proof that an event existed no later than a given moment comes from Bitcoin through OpenTimestamps, which anyone may obtain for any batch of events.
- **Copies are the archive.** Guardians keep full or partial verified copies. Signed manifests describe exactly which events a copy contains, so copies can be compared, merged and checked for completeness against the manifest.
- **Roles are functions, not positions.** Anyone may run a Relay, a Guardian or a Witness without permission. A Witness signature is additional evidence that someone saw and checked an object; it is never required for an event to exist.
- **Verification and moderation are separate.** The protocol defines what is valid. Each Relay, Guardian and client decides what it is willing to store, serve or display. Signed filter lists are shared recommendations, never commands.
- **The protocol is for public memories and sealed letters, and it carries conversations without keeping them.** A letter (Section 4.8) is end-to-end encrypted and opens after a date, only for its recipients. Conversations are MLS messages in transient events (Sections 3.7, 4.9, 4.10) that expire from Relays and never enter the archive. Private notes are not HMP events.

What HMP 2 cannot do, by design: it cannot guarantee that a single complete archive of everything ever written exists, it cannot prove who an author is, and it cannot force anyone to delete or to keep anything.

---

## 1. Primitives

| Purpose | Algorithm | Reference |
| --- | --- | --- |
| Text encoding | UTF-8, Unicode scalar values only | RFC 3629 |
| Canonical JSON | JCS, HMP integer profile (Section 2) | RFC 8785 |
| Hash | SHA-256 | FIPS 180-4 |
| Signatures | Composite ML-DSA-65 + Ed25519 (`id-MLDSA65-Ed25519-SHA512`) for every event except `mls_message`; Ed25519 with strict verification for `mls_message` (Section 1.3) | RFC 10073; FIPS 204; RFC 8032 |
| Merkle tree | Certificate Transparency construction | RFC 9162 Section 2.1 |
| Lineage tag | PBKDF2-HMAC-SHA256 | RFC 8018 |
| Binary text encoding | base64url without padding for keys and signatures; lowercase hex for digests | RFC 4648 |
| Timestamps | RFC 3339 UTC, exactly `YYYY-MM-DDTHH:MM:SSZ` | RFC 3339 |
| Time proofs | OpenTimestamps over Bitcoin | opentimestamps.org |
| Letter encryption (Section 4.8) | XChaCha20-Poly1305; HKDF-SHA256; X-Wing (ML-KEM-768 + X25519) | draft-irtf-cfrg-xchacha; RFC 5869; draft-connolly-cfrg-xwing-kem |
| Letter time lock (Section 4.8) | drand quicknet beacon, tlock in age format | drand.love; age-encryption.org |
| Messaging (Sections 4.9, 4.10) | MLS with cipher suite 0xF018, `MLS_256_XWING_CHACHA20POLY1305_SHA256_MLDSA65` (X-Wing, ChaCha20-Poly1305, SHA-256, ML-DSA-65; a private-use code point until the IETF assigns one) | RFC 9420; draft-ietf-mls-pq-ciphersuites |

### 1.1 Domain separation

Every hash and signature input that is not a raw Merkle node is domain-separated:

```
domain_input(SEP, data) = UTF8(SEP) || 0x00 || data
domain_hash(SEP, data)  = SHA256(domain_input(SEP, data))
object_hash(SEP, value) = HEX(domain_hash(SEP, JCS(value)))
```

### 1.2 Domain separator registry

| Separator | Used for |
| --- | --- |
| `HMP:EVENT:2Q` | Event identifier |
| `HMP:EVENT_SIG:2Q` | Author signature over the event identifier bytes |
| `HMP:KEY_LINK:2Q` | Signature by a new key accepting a key rotation |
| `HMP:SEGMENT:2` | Segment assignment of an event identifier |
| `HMP:TIMESTAMP:2` | Timestamp commitment digest |
| `HMP:LINEAGE:2` | Lineage tag salt |
| `HMP:LETTER:2` | Additional data of a letter payload |
| `HMP:LETTER_KEY:2` | HKDF info of the letter content key |
| `HMP:LETTER_SLOT:2` | Additional data of a letter slot |
| `HMP:LETTER_CODE:2` | HKDF info of a letter-code key |
| `HMP:MAILBOX:2` | Welcome mailbox of an MLS KeyPackage (Section 4.10) |
| `HMP:KEY_ID:1` | Key identifier (unchanged from HMP 1) |

A separator MUST NOT be reused for a different purpose. A changed format requires a new separator. HMP 1 separators other than `HMP:KEY_ID:1` are retired and MUST NOT be used by HMP 2 objects. `HMP:EVENT:2`, `HMP:EVENT_SIG:2` and `HMP:KEY_LINK:2`, used by Draft 2 with Ed25519 authors, are retired too ([HIP-0004](../hips/hip-0004-post-quantum-signatures-and-messaging.md)); events made with them are never valid.

### 1.3 Keys

HMP has two key types ([HIP-0004](../hips/hip-0004-post-quantum-signatures-and-messaging.md)). Every key is written in base64url without padding, and its type follows from its length.

**Composite keys** sign every event except `mls_message`, and every `new_key_sig`. They are the composite ML-DSA-65 + Ed25519 keys of RFC 10073 (`id-MLDSA65-Ed25519-SHA512`):

- A secret key is 64 bytes: the 32-byte ML-DSA seed (FIPS 204 `ML-DSA.KeyGen_internal`), then the 32-byte Ed25519 seed. Both are random and used for nothing else.
- A public key is 1984 bytes (2646 characters): the ML-DSA-65 public key (1952 bytes), then the Ed25519 public key (32 bytes). The Ed25519 component MUST be valid under the strict rule below.
- `sign(SEP, data)` signs `M = domain_input(SEP, data)` as RFC 10073 Section 3.2 specifies, with an empty context: `M' = "CompositeAlgorithmSignatures2025" || "COMPSIG-MLDSA65-Ed25519-SHA512" || 0x00 || SHA512(M)` (ASCII strings), the ML-DSA-65 signature of `M'` with context `"COMPSIG-MLDSA65-Ed25519-SHA512"`, then the Ed25519 signature of `M'`. The result is 3373 bytes (4498 characters): the ML-DSA signature (3309 bytes), then the Ed25519 signature (64 bytes).
- A composite signature is valid only if **both** components verify: ML-DSA-65 as FIPS 204 `ML-DSA.Verify` specifies, and Ed25519 under the strict rule below. Signers MAY use hedged or deterministic ML-DSA; verification does not depend on it.

**Ed25519 keys** are the one-time author keys of `mls_message` (Section 4.10):

- A secret key is the 32-byte seed. Public keys are 32 bytes (43 characters).
- `sign(SEP, data) = Ed25519.Sign(secret, domain_input(SEP, data))`, 64 bytes (86 characters).

**Both types:**

- `key_id = HEX(domain_hash("HMP:KEY_ID:1", public_key_bytes))`, over the whole public key.
- Ed25519 verification is strict, alone or as a component: public keys and `R` MUST be canonical point encodings, `S` MUST be less than the group order L, public keys of small order are rejected, and the cofactored equation `[8][S]B = [8]R + [8][k]A` of RFC 8032 Section 5.1.7 is checked. Every implementation MUST use this exact rule so that all verifiers accept and reject the same signatures.

A key is not an account and not an identity. It proves only that whoever signed held the key.

---

## 2. Canonical JSON

HMP uses RFC 8785 restricted to a profile that is trivial to reproduce in any language:

1. Numbers MUST be integers with absolute value at most 2^53 − 1. Fractions, exponents and `-0` are invalid. Integers serialize as plain decimal.
2. Strings MUST contain only Unicode scalar values. Serialization escapes `"` and `\` with a backslash, uses `\b \t \n \f \r` for those control characters, `\u00XX` (lowercase hex) for other characters below U+0020, and writes every other character literally as UTF-8.
3. Object members are sorted by key, comparing keys as sequences of UTF-16 code units.
4. No insignificant whitespace.

Parsers of protocol objects MUST reject duplicate keys, invalid UTF-8, unpaired surrogates (including escaped ones), non-integer numbers and trailing data. Implementations MUST NOT rely on a language's default JSON serializer as the canonicalization.

### 2.1 Text rules

Text fields MUST be NFC-normalized, MUST NOT begin or end with whitespace, and MUST NOT contain:

- Multiline fields: U+0000–U+0009, U+000B–U+001F, U+007F–U+009F, U+FDD0–U+FDEF, U+FFFE, U+FFFF. (Line feed U+000A is the only allowed control character.)
- Single-line fields: U+0000–U+001F, U+007F–U+009F, U+2028, U+2029.

Lengths are counted in Unicode code points. Creating software normalizes user input once (CRLF and CR to LF, NFC, trim). Verifiers MUST NOT normalize; they check.

---

## 3. Events

### 3.1 Envelope

A signed event is

```
{ "event": event, "sig": base64url signature }
```

and an event is

```
{
  "protocol": "HMP",
  "version": 2,
  "network": network name,
  "kind": "memory" | "retraction" | "key_rotation" | "manifest" | "attestation" | "filter_list" | "peer_hint" | "letter"
          | "key_package" | "mls_message",
  "author": public key,
  "created_at": RFC 3339 UTC,
  "nonce": 32 lowercase hex characters,
  "difficulty": integer 0..64,
  "prev": event identifier | null,
  "body": object defined by the kind (Section 4)
}
```

```
event_id = object_hash("HMP:EVENT:2Q", event)
sig      = sign("HMP:EVENT_SIG:2Q", event_id_bytes)   made with the author key
```

The identifier is not stored in the event; every holder computes it. Transport formats MAY carry it alongside for convenience, and a receiver MUST recompute it and refuse a mismatch.

All fields are REQUIRED; optional information is expressed with `null`. Unknown fields are invalid, at every level, unless a kind says otherwise.

### 3.2 Field rules

| Field | Rule |
| --- | --- |
| `network` | `^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$`. The public network is `humanity`. Any other name denotes a separate test or private network; events of one network are never valid in another |
| `author` | A valid composite public key; for `mls_message`, a valid Ed25519 public key (Section 1.3) |
| `created_at` | A real calendar time. It is the author's claim, not a proof (Section 7) |
| `nonce` | 32 lowercase hex characters. Creating software chooses it from a CSPRNG and MAY vary it to meet `difficulty` |
| `difficulty` | The number of leading zero bits the event identifier MUST have (Section 3.4) |
| `prev` | Optional link to an earlier event by the same author (Section 3.5), or `null` |

### 3.3 Size

The JCS encoding of an event MUST NOT exceed 24576 bytes, except `filter_list` events, which MUST NOT exceed 262144 bytes, `letter` events, which MUST NOT exceed 81920 bytes, and `key_package` events, which MUST NOT exceed 32768 bytes.

### 3.4 Proof of work

An event is valid only if the first `difficulty` bits of `event_id` (most significant bit of the first byte first) are zero. The difficulty is part of the signed event, so an event cannot claim more work than it did.

Proof of work is a spam cost, not money: it is not transferable, not rewarded and not a measure of trust. Relays MAY require a minimum difficulty per kind and announce it (Section 8.1). Creating software SHOULD choose a difficulty that a low-end phone reaches within a few seconds; the recommended default for memories is 16.

### 3.5 Author chains

An author MAY link an event to their previous event with `prev`. This lets readers follow one author's history and detect a missing event. It is optional, because many authors will want unlinkable events.

- `prev` MUST name an event by the same `author` key, or by a key that this key replaced through a valid rotation (Section 4.3).
- Two different events with the same `author` and the same `prev` are a **fork**. Both stay valid. Readers MUST NOT choose a winner; they show both and treat the fork as evidence that the key was used twice, possibly by two people.

### 3.6 Validity

A signed event is valid when all of the following hold:

1. The envelope and the event have exactly the specified fields and types; the body is valid for its kind, including the `new_key_sig` of a key rotation (Section 4.3).
2. `protocol` is `"HMP"` and `version` is `2`.
3. The size limit holds.
4. `event_id` meets `difficulty`.
5. `sig` verifies under `author` with `HMP:EVENT_SIG:2Q` over `event_id_bytes` (Section 1.3).

Validity is a local, context-free check. It never depends on a server, another event, a time source or a list of authorized keys. Rules that relate events to each other (retractions, rotations, chains, manifests) are interpretation rules applied by readers, never conditions of validity.

### 3.7 Transient events

`key_package` and `mls_message` are **transient kinds** ([HIP-0003](../hips/hip-0003-messaging-over-hmp.md)). Their body has an `expires_at` later than `created_at`.

- A Relay MUST NOT serve or list a transient event after its `expires_at`, and SHOULD delete it within one day after that. It MAY refuse one whose `expires_at` has passed.
- Guardians MUST NOT keep transient events (Section 9.1). Transient events MUST NOT appear in manifests, archives, timestamp commitments, `holds` attestations or `/v2/ids` lists.
- Expiry is a holder rule, not a validity rule: an expired event remains valid.

---

## 4. Kinds

### 4.1 `memory`

A public message to the future.

```
{
  "language": BCP 47 tag,
  "display_name": text 1..64 | null,
  "identity_type": "anonymous" | "pseudonym" | "self_declared_name",
  "authorship": "human" | "ai_assisted" | "undisclosed" | "transcribed",
  "assisted_by": public key | null,
  "origin": { "country": ISO 3166-1 alpha-2 | null, "region": text 1..100 | null } | null,
  "recipient": { "type": "next_generation" | "future_year" | "all_future_generations", "year": integer | null },
  "category": category,
  "content": multiline text 20..2000,
  "context_note": multiline text 1..500 | null,
  "lineage": lineage | null
}
```

- `origin` is `null` when nothing is declared; an origin object with both fields `null` is invalid.
- `language` is at most 35 characters and matches `^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$`.
- `display_name` is `null` if and only if `identity_type` is `anonymous`; otherwise it is single-line text.
- `assisted_by` is the composite public key of the person or program that helped record the message. It is REQUIRED when `authorship` is `transcribed`.
- `recipient.year` is REQUIRED for `future_year`, greater than the year of `created_at` and at most 99999; otherwise `null`.
- `content` is at most 8192 UTF-8 bytes.
- `category` is one of `personal_memories`, `life_lessons`, `love_and_family`, `hopes_for_the_future`, `warnings`, `philosophy`, `culture_and_traditions`, `scientific_knowledge`, `everyday_life`, `historical_observations`, `questions_for_future_generations`, `other`.
- A memory is text only. Images, audio, files and links to them are not part of HMP 2.

**Anonymity.** An `anonymous` memory has no display name, but its `author` key is still public. Creating software MUST use a fresh key for each anonymous memory unless the author explicitly chooses to link it to an existing key, and MUST tell the author that events signed with one key can be linked to each other.

**Lineage.** A lineage lets a family find the public memories written for it without revealing the family to anyone else:

```
family_secret = 16 random bytes
lineage_tag   = HEX(PBKDF2-HMAC-SHA256(password = family_secret,
                                       salt = UTF8("HMP:LINEAGE:2") || 0x00 || UTF8(network),
                                       iterations = 600000, dkLen = 32))
lineage = { "scheme": "pbkdf2-sha256-v2", "iterations": 600000, "tag": lineage_tag, "public_label": text 1..64 | null }
```

The family secret is written for humans as the 12-word BIP-39 English mnemonic of the 16 bytes and as 32 hex characters in groups of four. User-chosen phrases are not accepted. The content of a memory with a lineage is public like any other memory. Encrypted content is not part of HMP 2 (HIP-0001, Section 6).

### 4.2 `retraction`

The author withdraws one of their own events.

```
{ "target": event identifier, "reason": "author_withdrawal" | "mistake" | "safety" | "other", "note": text 1..500 | null }
```

A retraction applies only if its `author` is the target's author, or a key that replaced it through a valid rotation. Holders SHOULD stop serving the target's content when they hold a retraction that applies, and SHOULD keep a tombstone (Section 9.3) together with the retraction so that manifests stay verifiable. A retraction cannot force anyone. Creating software MUST say so before publication (Section 10.2).

### 4.3 `key_rotation`

The author moves to a new key, either routinely or because the old one was exposed.

```
{
  "new_key": public key,
  "reason": "rotation" | "compromise",
  "compromised_since": RFC 3339 UTC | null,
  "new_key_sig": base64url
}
```

- The event is signed by the old key (`author`). `new_key_sig = sign("HMP:KEY_LINK:2Q", key_id_bytes(author))`, made with the new key, proves that the holder of the new key accepts the link. It is checked as part of validity. `new_key` MUST differ from `author`.
- `compromised_since` is REQUIRED when `reason` is `compromise` and MUST be `null` otherwise. Readers flag events of the old key created after that time as possibly not the author's (if several compromise rotations exist, the earliest time applies; rotation events themselves are not flagged).
- A thief holding the old key can also publish a rotation. Two rotations of one key to different new keys are a conflict; readers MUST show both and MUST NOT treat either new key as the author's successor without the reader's own decision. Rotation is therefore a convenience for honest authors, not a recovery mechanism against theft. Creating software SHOULD let authors prepare and store a rotation to a recovery key in advance, offline.

### 4.4 `manifest`

A statement by its author that a set of events exists and is complete for a stated scope. Manifests are how copies are described, compared, merged and checked.

```
{
  "label": text 1..100 | null,
  "scope": { "kinds": [kind, ...], "segment_bits": integer 0..16, "segment": integer },
  "count": integer ≥ 0,
  "merkle_root": hex,
  "as_of": RFC 3339 UTC
}
```

- The set contains every event identifier in the scope that the author holds and considers valid at `as_of`: the kinds listed (non-empty, distinct, sorted) and, when `segment_bits` > 0, only identifiers in segment `segment` (Section 6). `segment` is less than `2^segment_bits`, and 0 when `segment_bits` is 0.
- `merkle_root` is the RFC 9162 root over the identifiers sorted in ascending byte order (Section 5.1), with leaves `SHA256(0x00 || id_bytes)`; `count` is their number. An empty set (`count` 0) has the root `SHA256("")` = `e3b0c442…b855`. Two honest holders of the same set produce the same root.
- The list of identifiers is published next to the manifest (Section 9.2). Anyone can check it against `merkle_root` and `count`, check that each event is valid and in scope, and compare it with another list.
- A manifest proves what one holder said it holds. It does not prove that the holder still holds it, or that no other events exist. Successive manifests of one holder SHOULD link through `prev`.

### 4.5 `attestation`

A statement by its author about an object identified by hash. This is the Witness function.

```
{ "subject": event identifier, "claim": "observed" | "verified" | "holds" }
```

- `observed`: the author saw the subject no later than the attestation's `created_at`.
- `verified`: in addition, the author checked the subject's validity and, for a manifest, every listed event.
- `holds`: the author keeps a complete copy of the subject (for a manifest, all its listed events or their tombstones) and is willing to serve it.

An attestation is evidence from one key. The number of attestations is not a measure of truth or trust, because one person can create any number of keys. Readers that rely on attestations MUST choose the keys they rely on themselves. Time claims in attestations are only as good as the attester; attestations that are timestamped (Section 7) carry the timestamp's proof.

### 4.6 `filter_list`

A published recommendation not to store, serve or show certain events.

```
{
  "label": text 1..100,
  "policy": multiline text 1..2000,
  "entries": [ { "id": event identifier, "reason": "illegal" | "personal_data" | "spam" | "harassment" | "author_request" | "other" }, ... ],
  "replaces": event identifier | null
}
```

- `entries` has 0 to 2000 elements with distinct `id` values, sorted by `id`.
- `policy` states what the list is for and how entries are chosen.
- `replaces` names an earlier filter list by the same author that this one supersedes.
- A filter list has no authority. Each Relay, Guardian and client chooses which lists, if any, it applies, and SHOULD disclose them (Section 8.1). Applying a list never changes the validity of an event; a holder that drops content keeps a tombstone.

### 4.7 `peer_hint`

An offer to serve, published by whoever runs a Relay or a Guardian.

```
{
  "roles": ["relay" | "guardian" | "witness", ...],
  "endpoints": [endpoint URL, ...],
  "segments": { "segment_bits": integer 1..16, "segments": [integer, ...] } | null,
  "label": text 1..64 | null,
  "region": text 1..100 | null,
  "status": "active" | "withdrawn"
}
```

- `roles` is non-empty, distinct and sorted. `endpoints` has 0 to 5 distinct URLs; an endpoint URL is at most 300 characters and matches `^https://[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*$` (no query, fragment or credentials). On every network other than `humanity`, `http://localhost` and `http://127.0.0.1` (with optional port and path) are also valid, for local testing.
- `segments` is `null` for a holder of every segment; otherwise its `segments` are distinct, sorted and less than `2^segment_bits`.
- The newest `peer_hint` of a key (by `created_at`, ties broken by the larger `event_id`) replaces its earlier ones.
- An endpoint is untrusted transport. Everything obtained through it is verified.

---

### 4.8 `letter`

A sealed letter to specific people, opened after a date ([HIP-0002](../hips/hip-0002-sealed-letters-and-durable-personal-data.md)). It is the only kind that carries private content, and only end-to-end encrypted.

```
{
  "scheme": "hmp-letter-1",
  "open_after": RFC 3339 UTC,
  "timelock": { "beacon": "drand-quicknet", "chain_hash": quicknet chain hash, "round": integer >= 1, "ciphertext": base64url },
  "slots": [ slot, ... ]   1..8 slots, in random order,
  "payload": base64url
}

slot = { "type": "key",  "kem": "x-wing",      "enc": base64url (1120 bytes), "wrapped": base64url (72 bytes) }
     | { "type": "code", "kdf": "hkdf-sha256", "salt": base64url (16 bytes),  "wrapped": base64url (72 bytes) }
```

**Validity.** These rules are structural; nobody can check the content:

- `chain_hash` is `52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971`, the drand quicknet chain (BLS signatures on G1, RFC 9380 hashing, genesis 1692803367, period 3 seconds).
- `open_after` equals the start of `round`, which is `genesis + (round − 1) × 3` seconds. It is later than `created_at`.
- `timelock.ciphertext` is a binary age file of at most 1024 bytes. It has exactly one stanza, `tlock {round} {chain_hash}`, followed by the header MAC and exactly 64 bytes of payload: one 32-byte key.
- The decoded payload is 24 + *c* + 16 bytes long, where *c* is one of 1024, 2048, 4096, 8192, 16384 or 32768.
- All base64url values are canonical.
- `prev` is `null`.
- The JCS encoding of the event is at most 81920 bytes (Section 3.3).

**Encryption.** The letter is encrypted as follows:

```
K_t     = 32 random bytes                       # released by the beacon at the round
K_r     = 32 random bytes                       # released to recipients
K       = HKDF-SHA256(ikm = K_r || K_t, salt = none, info = "HMP:LETTER_KEY:2", L = 32)
payload = nonce(24) || XChaCha20-Poly1305(K, nonce, pad(JCS(content)),
                                          aad = domain_input("HMP:LETTER:2", UTF8(network) || 0x00 || UTF8(open_after)))
timelock.ciphertext = tlock(K_t, round)        # drand tlock, age format, binary
key slot:  (enc, ss) = X-Wing.Encaps(recipient public key)                 # draft-connolly-cfrg-xwing-kem
           wrapped   = nonce(24) || XChaCha20-Poly1305(ss, nonce, K_r, aad = domain_input("HMP:LETTER_SLOT:2", enc))
code slot: key       = HKDF-SHA256(ikm = UTF8(code), salt, info = "HMP:LETTER_CODE:2", L = 32)
           wrapped   = nonce(24) || XChaCha20-Poly1305(key, nonce, K_r, aad = domain_input("HMP:LETTER_SLOT:2", salt))
pad(x)  = x || 0x80 || 0x00 ... up to the smallest size class above len(x)
```

- A **letter code** is 30 characters of Crockford base32 (150 bits), written in six groups of five. Readers accept lower case, spaces and hyphens, and read I and L as 1 and O as 0.
- A **letter key** is an X-Wing key pair: a 1216-byte public key and a 32-byte secret seed.
- To open a letter, a recipient unwraps `K_r` from a slot, gets `K_t` from the beacon of `round` once it is public (or from the writer, who keeps it), and decrypts the payload.

**Content.** The decrypted content is the private object `{ "to": single-line 1..120, "from": single-line 1..120 | null, "body": multiline 1..10000 code points and at most 30000 bytes, "language": BCP 47, "written_at": RFC 3339 UTC }`. It is never shown to anyone but its writer and recipients.

**Writing letters.** Creating software MUST:

- sign every letter with a fresh key used for nothing else;
- give the writer a key slot;
- keep `K_t` and the letter's author key in the writer's encrypted storage, so the writer can retract the letter or release it if the beacon stops;
- follow the safeguards of Section 10.2 adapted to letters ([HIP-0002](../hips/hip-0002-sealed-letters-and-durable-personal-data.md) Section 5);
- describe the opening date as a lock that relies on the drand network and its pairing-based cryptography, and never promise that a recipient cannot open the letter before it ([HIP-0004](../hips/hip-0004-post-quantum-signatures-and-messaging.md) Section 4.4). Secrecy from everyone else does not depend on the lock: the content key also needs `K_r`.

Recipient names never appear outside the payload.

### 4.9 `key_package`

MLS KeyPackages with which others can add the author to conversations ([HIP-0003](../hips/hip-0003-messaging-over-hmp.md)). Transient (Section 3.7).

```
{
  "scheme": "hmp-mls-1",
  "cipher_suite": integer 1..65535,
  "key_package": base64url (1..16384 bytes),
  "role": "person" | "bot",
  "relays": [relay URL, ...],
  "expires_at": RFC 3339 UTC
}
```

- `key_package` is an MLS KeyPackage (RFC 9420 Section 10). Its credential is a basic credential whose identity begins with the 32 bytes of `key_id(author)`. Clients MUST check this before use; validity does not parse MLS.
- `relays` has 1 to 5 distinct URLs, each following the endpoint rule of Section 4.7: where the author reads messages.
- `expires_at` is later than `created_at` and at most 90 days after it.
- `role` is the author's claim. Clients MUST show members whose key packages claim `bot` as bots.
- The author is the person's messaging key, used for nothing else. `prev` is `null`.

### 4.10 `mls_message`

One MLS message (RFC 9420 Section 6), or one part of it: a Welcome, Commit, Proposal or application message. Transient (Section 3.7).

```
{
  "scheme": "hmp-mls-1",
  "mailbox": 64 lowercase hex characters,
  "payload": base64url (1..16384 bytes),
  "part": null | { "of": 64 lowercase hex characters, "index": integer 0..63, "count": integer 2..64 },
  "expires_at": RFC 3339 UTC
}
```

- `expires_at` is later than `created_at` and at most 30 days after it. `prev` is `null`.
- Group mailbox of an epoch: `HEX(MLS-Exporter("HMP mailbox 2", "", 32))`. Messages of an epoch, including the Commit that ends it, go to that epoch's mailbox.
- Welcome mailbox: `HEX(domain_hash("HMP:MAILBOX:2", KeyPackageRef))`, for the KeyPackage used to add the new member (RFC 9420 Section 5.2).
- Creating software MUST sign every `mls_message` with a fresh key used for nothing else, MUST send content only as MLS PrivateMessages, and SHOULD pad them to a multiple of 256 bytes.
- **Parts.** An MLS message longer than 16384 bytes is sent as `count` events in the same mailbox, each with `part` set: `of` is the SHA-256 of the whole MLS message, `index` is less than `count`, and part `index` carries bytes `16384 × index` up to the next 16384 (the last part may be shorter). A message of at most 16384 bytes is sent whole, with `part` `null`. Post-quantum Welcome and Commit messages carry keys and signatures of several kilobytes per member and need parts ([HIP-0004](../hips/hip-0004-post-quantum-signatures-and-messaging.md) Section 4.3).
- Readers keep the parts of each `of` and pass the message to MLS once the concatenation of one part per index has SHA-256 equal to `of`. Anyone who knows a mailbox can add false parts, so readers keep several candidates per index and try combinations within a small bound. Validity does not relate parts to each other.

## 5. Merkle trees

### 5.1 Construction

RFC 9162 Section 2.1:

```
leaf_hash(id)       = SHA256(0x00 || id_bytes)
node_hash(l, r)     = SHA256(0x01 || l || r)
MTH([])             = SHA256("")
MTH([d])            = leaf_hash(d)
MTH(D[n]), n > 1    = node_hash(MTH(D[0:k]), MTH(D[k:n])), k = largest power of two < n
```

Sets are trees over identifiers in ascending byte order without duplicates.

### 5.2 Inclusion proofs

`{ "leaf_index", "tree_size", "path": [hex, ...] }`, verified with the algorithm of RFC 9162 Section 2.1.3.2. Verifiers MUST reject paths longer than 64 elements.

---

## 6. Segments

Partial copies divide the archive into segments so that a phone can keep a small, well-defined part:

```
segment_hash(id)       = domain_hash("HMP:SEGMENT:2", id_bytes)
segment(id, bits)      = the first `bits` bits of segment_hash(id), read as an unsigned integer (bits = 0 gives 0)
```

The segment is computed from a separate hash because proof of work biases the leading bits of identifiers.

- A Guardian that keeps a partial copy chooses a number of bits and one or more segments, prefers segments that its peers' manifests and peer hints show as least replicated, and publishes manifests per segment.
- Segment choice is a local policy. The protocol defines only how events map to segments, so that independent programs agree.

---

## 7. Time

HMP 2 distinguishes three kinds of time and MUST NOT present one as another:

| Kind | Source | Meaning |
| --- | --- | --- |
| Claimed | `created_at` of an event | What the author's device said. It can be wrong or false |
| Observed | `created_at` of an attestation | What one attester claims. As good as that attester |
| Proven | OpenTimestamps attestation in Bitcoin | The data existed no later than the Bitcoin block time |

### 7.1 Timestamp commitments

Anyone may timestamp any set of identifiers (events, manifests, attestations):

```
commitment = {
  "protocol": "HMP", "version": 2, "type": "timestamp_commitment",
  "network": network name,
  "count": integer ≥ 1,
  "merkle_root": root over the identifiers in ascending byte order (Section 5.1)
}
timestamp_digest = domain_hash("HMP:TIMESTAMP:2", JCS(commitment))
```

The 32-byte `timestamp_digest` is submitted to OpenTimestamps. A **timestamp proof** for one identifier is

```
{
  "protocol": "HMP", "version": 2, "type": "timestamp_proof",
  "id": identifier,
  "commitment": commitment,
  "inclusion_proof": { "leaf_index", "tree_size", "path" },
  "ots": base64 of the .ots file
}
```

It is valid when the inclusion proof places `id` under `commitment.merkle_root` with `tree_size = count`, and the OpenTimestamps proof attests `timestamp_digest` in a Bitcoin block. The Bitcoin block time is the proven upper bound for the event's existence.

- Timestamp proofs are not events and need no signature: they prove themselves. Anyone may collect, copy and serve them.
- Timestamping is never a condition of validity. When Bitcoin or OpenTimestamps calendars are unavailable, events are created, signed and shared as usual, and are timestamped later.
- A claimed `created_at` later than the proven time by more than two hours is inconsistent; readers show the proven time and flag the claim.
- Nothing personal is ever written to Bitcoin: only a 32-byte digest of a commitment.

---

## 8. Relays

A Relay accepts events, keeps them under its own policy and serves them. Anyone may run one. The interface below is HTTP and JSON so that it runs on a small server, a home device, a Cloudflare Worker or any later platform. Other transports (WebSocket, Nostr, local network exchange, files) MAY carry the same signed events.

### 8.1 Interface

```
GET  /v2/info                          Relay description and policy
POST /v2/events                        Submit one signed event
GET  /v2/events/{event_id}             One signed event
GET  /v2/events?kind=&kinds=&author=&author_id=&mailbox=&segment_bits=&segment=&after=&limit=
                                        { "events": [...], "next": cursor, "more": boolean }: served events in the order
                                        this relay received them; author_id= takes the key_id of the author key;
                                        mailbox= takes up to 50 comma-separated mailboxes (Section 4.10)
GET  /v2/ids?kind=&kinds=&author=&segment_bits=&segment=&after=&limit=
                                        { "ids": [...], "next": cursor, "more": boolean }: identifiers served, for
                                        comparison of copies
GET  /v2/timestamps                    Timestamp commitments made by this node
GET  /v2/timestamps/{id}               { "status", "proofs": [...] }: timestamp proofs known for an identifier
POST /v2/timestamps                    Submit a timestamp proof
```

`/v2/info` returns

```
{
  "protocol": "HMP", "version": 2, "type": "relay_info",
  "network": network name,
  "software": text,
  "min_difficulty": { kind: integer, ... },
  "max_event_bytes": integer,
  "policy": text,                     the relay's own content policy in plain words
  "filter_lists": [event identifier, ...],   filter lists the relay applies
  "retention": text,                  what the relay keeps and for how long
  "operator_key": public key | null   the key that signs this relay's manifests and peer hint, if any
}
```

### 8.2 Behavior

- `after` is an opaque cursor. `next` is the cursor to continue from later: the position after the last item returned, or the given cursor when nothing was returned. `more` is true when the client should ask again now. Lists omit events the relay withholds.
- A Relay MUST verify every event it accepts and every event it serves (Section 3.6). It MUST NOT alter an event.
- Submissions are answered with `202` (accepted), `200` (already held), `422` (invalid, with the failed rule), `403` (refused by policy, with a reason code), `413` (too large) or `429` (rate limited). Errors are `{ "error": { "code", "message", "details" } }`.
- A Relay MAY refuse any event for any reason stated in its policy, including a minimum difficulty, a rate limit, a filter list, a legal obligation or limited space. Refusal by one Relay does not affect validity.
- A Relay that withholds an event it once served answers `451` with `{ "error": { "code": "withheld", "details": { "id", "reason", "by": retraction or filter list identifier | null } } }` and keeps the tombstone.
- A Relay SHOULD NOT keep IP addresses longer than needed for rate limiting, and SHOULD use rotating keyed hashes for that purpose.
- A Relay follows the expiry rules of Section 3.7 for transient events, and omits them from `/v2/ids`.

---

## 9. Copies and archives

### 9.1 Guardian behavior

A Guardian keeps a verified copy of all segments or of chosen segments:

1. Obtain events from any sources: Relays, other Guardians, local network peers, files, disks.
2. Verify each event (Section 3.6) before storing it. Store nothing that fails.
3. Compare its identifier lists with peers per segment (Section 8.1 `/v2/ids`) and fetch what is missing.
4. Apply its own policy: which kinds, which segments, which filter lists, how much space. Transient events (Section 3.7) are never kept.
5. Publish manifests and `holds` attestations if it wants to be counted, and a `peer_hint` if it wants to serve.

A Guardian never needs permission, never needs to identify itself, and never has to store content it is unwilling to hold.

### 9.2 Archive layout

An HMP 2 archive is a directory, a tar file or any equivalent mapping of paths to bytes:

```
/hmp-archive.json                         { "protocol": "HMP", "version": 2, "type": "archive", "network" }
/events/{id[0:2]}/{id}.json               signed event, exact JCS bytes
/tombstones/{id[0:2]}/{id}.json           { "id", "reason": "retracted" | "filtered" | "policy" | "unavailable", "by": identifier | null }
/manifests/{manifest_id}.ids              identifiers of the manifest's set, one lowercase hex per line, ascending
/timestamps/{root}.json                   timestamp commitment
/timestamps/{root}.ids                    committed identifiers, same format as manifest lists (optional)
/timestamps/{root}.ots                    OpenTimestamps proof
```

Event files are byte-exact JCS so that the file hash relates directly to the identifier. Locations (URLs, IPFS CIDs, Arweave transactions) are separate, replaceable metadata and never part of any hashed object.

### 9.3 Tombstones

A holder that does not keep an event's content (retraction, filter list, policy, loss) MAY keep a tombstone. A manifest MAY list identifiers whose content its author holds only as a tombstone; its `holds` claim then means "holds the event or its tombstone". Readers report such events as "content not available from this source".

### 9.4 Archive verification

A verifier checks:

1. Every event file is a valid signed event (Section 3.6) whose identifier equals its file name and whose `network` equals the archive's.
2. Every manifest list file is sorted, without duplicates, consistent with its manifest's `count` and `merkle_root`, and every listed identifier is in the manifest's scope wherever the event is present.
3. Every timestamp proof present is internally consistent (Section 7.1); the OpenTimestamps part is checked with OpenTimestamps software.
4. Completeness: for each manifest, how many listed identifiers are present neither as events nor as tombstones (a report, not an error). Timestamp commitments without an `.ots` file are reported. Paths outside the layout are ignored and reported.
5. Interpretation reports over the valid events: author-chain forks, rotation conflicts, every retraction with its status (`applies`, `not_author`, `target_unknown`), `prev` links to unrelated keys, and events after a declared compromise.

All event files, tombstones, manifest lists' events and commitments MUST be byte-exact JCS; a non-canonical event file is an error and the event is not used.

Error codes of the reference implementations: `archive_info_missing`, `archive_info_invalid`, `json`, `not_canonical`, `shape`, `size`, `encoding`, `difficulty`, `signature`, `network_mismatch`, `id_mismatch`, `misplaced`, `tombstone_invalid`, `manifest_missing`, `manifest_unsorted`, `manifest_count_mismatch`, `manifest_root_mismatch`, `out_of_scope`, `timestamp_missing`, `timestamp_invalid`, `timestamp_root_mismatch`, `timestamp_inclusion`. Readers that know a proven time check `claimed_time_after_proof` (Section 7.1).

### 9.5 Merging and recovery

Because a collection is a set, copies merge by union. Recovering the archive after the loss of any number of Relays and Guardians means: collect every reachable copy, verify each event, take the union, and compare the result with the most recent manifests found. A recovery is **complete with respect to a manifest** when every identifier it lists is present as an event or a tombstone. Nothing can prove that no unknown events exist anywhere; HMP 2 does not claim it.

---

## 10. Clients

A client is any program people use to write, read or keep memories: the official apps, a website, a command-line tool, a third-party application. These requirements protect the people using them; they are not conditions of validity.

### 10.1 Identity

- A client creates keys locally. It MUST NOT require an account, a phone number, an email address or any other identifier to create, sign or read events.
- Secret keys stay on the author's devices, in the platform's key store where one exists. A client MUST NOT send a secret key to any server.

### 10.2 Publishing

Before an author publishes a memory, the client MUST:

1. Show the complete event as it will be published, including every public field and the fact that the author key is public.
2. Explain plainly that publication is public, that copies may be made by anyone and kept indefinitely, that a retraction asks holders to stop serving the memory but cannot force them, and that nothing guarantees eternal storage.
3. Obtain the author's explicit confirmation.
4. Hold the signed event on the device for a withdrawal window before sending it anywhere. The default is 24 hours; the author MAY shorten or extend it. During the window the author can delete the event and it never leaves the device.

A client MUST NOT publish anything automatically, MUST NOT turn private notes, family content or conversations into events, and MUST NOT let an AI agent or integration publish on the author's behalf without a separate confirmation of that specific event.

### 10.3 Reading

- A client MUST distinguish claimed, observed and proven time (Section 7).
- A client MUST show author-chain forks and rotation conflicts when it shows the affected events.
- A client applies its own content policy and filter lists. Official clients distributed through app stores apply the filtering, reporting and blocking those stores require. A client SHOULD tell its users which policy and lists it applies.

### 10.4 Contribution

A client MAY offer to act as a Guardian. Contribution MUST be opt-in, MUST have a storage limit chosen by the person, and MUST respect the platform's battery and network conditions (for example Wi-Fi only by default). Using a client MUST NOT depend on contributing.

---

## 11. Private data

HMP 2 carries public memories and sealed letters. Letters are the only private content an HMP event may hold, end-to-end encrypted as Section 4.8 requires and only with the writer's informed consent ([HIP-0002](../hips/hip-0002-sealed-letters-and-durable-personal-data.md)). Conversations travel as MLS messages in transient events (Section 3.7, [HIP-0003](../hips/hip-0003-messaging-over-hmp.md)): end-to-end encrypted, sent only to Relays the participants chose, expiring after at most 30 days and never archived. Private notes and family spaces belong to applications that keep them on the owners' devices and services they choose. Conversations and other private data MUST NOT be expressed as archived HMP events, MUST NOT be sent to Relays or Guardians the owners did not choose, and MUST NOT be included in manifests, timestamps or filter lists.

Holders MAY refuse letters, like any kind. A letter in the archive cannot be deleted by anyone; its confidentiality lasts only as long as X-Wing and XChaCha20-Poly1305 hold (Section 12).

---

## 12. Threats and limits

| Threat | Response in HMP 2 | What remains |
| --- | --- | --- |
| Spam and mass AI-generated publishing | Proof of work, Relay rate limits and minimum difficulty, filter lists | Determined spam can be paid for with computation; holders filter |
| Sybil Witnesses or Guardians | Counts of attestations are never trust; readers choose keys; proven time comes from Bitcoin, not votes | No protocol-wide reputation exists, by design |
| Censorship of a Relay or domain | Any number of Relays, Guardians, local exchange, file copies | Requires that someone keeps and shares copies |
| Illegal or harmful content | Every holder's own policy, tombstones, filter lists, app store filtering in official clients | No one can erase all copies, and no one can force others to keep them |
| Author key loss | Fresh keys per anonymous memory; prepared offline rotation to a recovery key | Lost keys cannot sign retractions |
| Author key theft | `key_rotation` with `compromise`; conflicts shown | A thief with the key can sign as the author |
| Forged time | Claimed time never presented as proof; OpenTimestamps | Events not yet timestamped have no proven time |
| False claims of holding copies | `holds` is a claim; peers request random identifiers from claimed segments; recovery exercises | Proof of storage is not part of the protocol |
| Loss of segments | Replication preferences for rare segments, manifests per segment, recovery exercises | Data that nobody kept is lost |
| Cross-network replay | `network` is signed | — |
| Malleability | Strict Ed25519, deterministic ML-DSA verification, canonical JSON, identifiers over the whole event | — |
| Retraction abuse | Only the author key (or its successor) can retract | Retraction depends on holders' good will |
| Correlation of an author's events | Fresh keys by default for anonymous memories; `prev` is optional | Writing style and metadata can still link events |
| Relay metadata | Short retention, keyed hashes, any transport including Tor | A Relay sees the connection it receives |
| Cryptographic obsolescence | Composite ML-DSA-65 + Ed25519 signatures, valid only while both components hold and secure while either does (HIP-0004); new versions with new separators; re-timestamping old commitments under new algorithms | Old signatures lose meaning if both ML-DSA-65 and Ed25519 are broken before re-timestamping |
| Encrypted letters in a permanent archive | X-Wing (post-quantum hybrid) key slots, 256-bit content keys, fresh author key per letter, no recipient identifiers, padded sizes | A future break of these primitives exposes every archived letter to everyone holding a copy; opening date and size class are public; the time lock (BLS12-381) is not post-quantum and only delays recipients |
| Messages and key packages on Relays | MLS end-to-end encryption; fresh author key per message; mailboxes from MLS secrets; expiry after at most 30 (messages) or 90 (key packages) days; never archived | A Relay that ignores expiry keeps ciphertext; it sees connections, times, sizes and mailboxes read; key packages show when a messaging key is active |
| Malicious software update | Signed, reproducible releases from independent builders | Users must verify what they install |

---

## 13. Versioning

Changes to HMP are proposed as Humanity Improvement Proposals ([docs/hips](../hips/README.md)). Nobody can impose a version: implementers decide what to implement, and people decide what to run. New algorithms and changed formats are introduced as new versions with new separators. Objects keep their original bytes, identifiers and signatures forever; later versions may add new commitments over old objects, never rewrite them.

---

## 14. Test vectors

`tests/protocol-vectors/v2/` (generated by `pnpm vectors`, deterministic) is reproduced by the TypeScript implementation (`packages/protocol/src/v2`, tests in `packages/protocol/test/v2.test.ts`) and by the Python verifier (`python3 -I verifiers/python/hmp2_verify.py vectors tests/protocol-vectors/v2`):

| File | Rules |
| --- | --- |
| `composite.json` | Section 1.3: composite and Ed25519 keys (secret, public key, key_id) and signatures, valid and invalid (wrong component, swapped components, wrong or retired separator). Also reproduced by `verifiers/rust` with RustCrypto `ml-dsa` and `ed25519-dalek`, including key derivation |
| `events.json` | Valid events of every kind; invalid events each breaking one rule of Sections 3–4, signed correctly otherwise, including composite signatures with one broken component, a non-canonical Ed25519 `S`, malformed ML-DSA hints, and authors of the wrong key type |
| `agreement.json` | Deterministic single-field mutations of valid events, re-signed, with the verdict both implementations must reach |
| `pow.json`, `segments.json` | Section 3.4 and Section 6 |
| `sets.json` | Section 5: set roots, inclusion proofs, invalid lists |
| `timestamps.json` | Section 7.1: commitment digest, valid and invalid proofs (the `ots` field is a placeholder) |
| `lineage.json` | Section 4.1 lineage tags |
| `events.json` (transient kinds) | Sections 4.9 and 4.10: valid `key_package` and `mls_message` events and invalid ones; the MLS bytes are random because validity does not parse MLS |
| `letters.json` | Section 4.8: content key and code key derivation, letter codes, round times, padding; opening by key and by code, and refusals. The Python verifier reproduces all but opening, which needs X-Wing, XChaCha20-Poly1305 and tlock; `verifiers/rust` reproduces opening with libraries independent of the TypeScript implementation |
| `interpretation.json` | Sections 3.5, 4.2, 4.3: forks, rotation conflicts, retraction status, invalid `prev`, events after compromise |
| `archive/`, `archive-report.json` | Section 9: the complete report for a sample archive and the errors for tampered copies |

Canonical JSON and strict Ed25519 alone are shared with HMP 1 and covered by `tests/protocol-vectors/jcs.json` and `signatures.json`. Within the field limits of Section 4 no event reaches the size limits of Section 3.3; those limits are a safety bound and have no vector.
