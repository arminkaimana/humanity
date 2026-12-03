# HIP-0004: Post-quantum signatures and messaging before the first public event

- Status: Proposed (2026-12-03; complete and open for review). Implemented: HMP-2 Draft 3 with composite event signatures, the new size limits and `author_id`, vectors reproduced in TypeScript, Python and Rust; composite keys in the node, the messenger and the clients; the letter date-lock wording; the MLS suite 0xF018 (X-Wing + ML-DSA-65) with messages in parts, checked on iOS and Android; release signatures by an Ed25519 and an ssh-mldsa44-ed25519 key, both required, used for release v2.0.0. Open: a second MLS implementation of suite 0xF018 (Section 4.3)
- Type: Protocol and Client
- Created: 2026-12-03
- Requires: HIP-0001, HIP-0002, HIP-0003
- Replaces: none (amends HMP-2 Sections 1, 3, 4.3, 4.8–4.10, 12 and 14, and SPECIFICATION Section 10)

## 1. Summary

Every HMP event is signed with Ed25519, chats use MLS cipher suites built on X25519 and Ed25519, and the date lock of letters uses drand's BLS12-381 pairing-based signatures. In the first days of December 2026 the NSA asked to move away from exactly these families "immediately", after AI companies disclosed new results.

The network `humanity` has no event yet, and its archive is meant to last for generations. This HIP therefore changes HMP 2 **before its first public event**:

- every event that a later reader relies on is signed with a **composite ML-DSA-65 + Ed25519** signature;
- chats move to an MLS cipher suite with **X-Wing and ML-DSA-65**;
- letters keep their encryption, which is already post-quantum, and say honestly what their date lock depends on;
- releases are signed with a **post-quantum hybrid key** as well as the hardware key.

Nothing in this HIP invents cryptography. It uses FIPS 204 (ML-DSA), the IETF composite signature construction, the X-Wing KEM already used by letters, and MLS cipher suites from the IETF MLS working group.

## 2. Why now

**What was reported (2–3 December 2026).** Sources partly conflict, and the NSA advisory text was read only as quoted by others.

- The NSA told operators of national security systems to accelerate the move to post-quantum cryptography immediately. The reason it gave was "recent discoveries" disclosed by AI companies.
- The advisory asks to inventory elliptic curves other than P-384 and P-521, EdDSA, and pairing-based cryptography.
- A joint NSA, CISA and ONCD statement says the advances are not an immediate and widespread threat.
- Eight companies endorsed moving to the NIST post-quantum standards as soon as possible: Amazon, Anthropic, Apple, Cloudflare, Google, Microsoft, OpenAI and Oracle.
- Independent cryptographers read the advisory as a sign that 256-bit elliptic curves (P-256, X25519, Ed25519) may be much weaker than believed, through a classical attack. RSA is not named in the advisory.

**Separately**, on 30 November 2026 Anthropic published theoretical quantum attacks on the lattice problems behind ML-KEM and ML-DSA. Reviewers agree these are far from practical at the standardized parameter sets. The review group's advice is to continue the move to post-quantum algorithms and to prefer higher security levels.

**Why it matters for HMP.**

- **Signatures are the record.** Anyone who can forge Ed25519 can write memories, retractions and key rotations in anyone's name. Starting `humanity` on Ed25519 alone would put the first generation of memories on an algorithm already under suspicion.
- **Chats can be recorded now and read later.** Relays and networks see the ciphertext of every message.
- **Launch is irreversible.** Changing the algorithms before the first public event costs nothing in compatibility. Changing them afterwards needs a new version, and old signatures lose meaning (HMP-2 Section 12).

The response does not depend on knowing exactly what was found. A composite signature stays secure as long as either of its parts does. If the elliptic-curve concern turns out to be overstated, the cost is only larger events.

## 3. Where public-key cryptography is used today

| Use | Algorithm today | What a break would allow | Verdict |
| --- | --- | --- | --- |
| Event signatures (all kinds), key rotation links | Ed25519 | Forged memories, retractions, rotations, manifests, attestations, filter lists, key packages | **Change**: composite ML-DSA-65 + Ed25519 (Section 4.1) |
| Messaging key (identity of a person in chats) | Ed25519 key that signs `key_package` events | Anyone could publish key packages as anyone and join chats in their name | **Change** with event signatures |
| MLS cipher suites 1 and 3 | X25519 (HPKE), Ed25519 (MLS signatures) | Recorded chats decrypted later; members impersonated | **Change**: X-Wing + ML-DSA-65 (Section 4.3) |
| `mls_message` envelope | Fresh Ed25519 key per message | Nothing of value: the key is used once and identifies nobody; authenticity is inside MLS | Keep |
| Letter key slot | X-Wing (ML-KEM-768 + X25519) | Nothing while ML-KEM-768 holds | Keep |
| Letter code slot | HKDF from a 150-bit code, XChaCha20-Poly1305 | Not affected | Keep |
| Letter date lock | drand quicknet, BLS12-381 (pairing-based) | A recipient who holds the code could open the letter before its date. Outsiders still cannot: the content key also needs the recipient's part | Keep, with honest wording (Section 4.4) |
| Release signatures | `ed25519-sk` OpenSSH key on a hardware token | A forged release signature (reproducibility still exposes changed bytes) | **Add** a post-quantum hybrid key (Section 4.5) |
| Time proofs | OpenTimestamps: SHA-256 and Bitcoin proof of work | Not affected: proofs are hash chains to block headers | Keep |
| Notes in the cloud, device transfer, lineage tag | XChaCha20-Poly1305, scrypt, HKDF, PBKDF2 | Not affected | Keep |
| HTTPS to relays | TLS of the host | Recorded traffic decrypted later | Recommend hybrid key exchange (X25519MLKEM768); Cloudflare already offers it |

## 4. Proposed changes

### 4.1 Composite event signatures

- **Algorithm.** The composite ML-DSA-65 + Ed25519 signature of the IETF LAMPS composite signatures specification (draft-ietf-lamps-pq-composite-sigs, approved for publication as a Proposed Standard; the RFC number is to be confirmed). A signature is valid only if **both** components verify. HMP uses that construction exactly, including its message representative and labels. It does not concatenate signatures in a format of its own.
- **Inputs.** Domain separation stays as in HMP-2 Section 1.1: the signed message is `domain_input(SEP, data)`.
- **Strictness.** The Ed25519 component keeps the strict rule of Section 1.3. The ML-DSA component is verified as FIPS 204 specifies, which is deterministic. Every implementation MUST accept and reject the same signatures, and vectors cover malformed components.
- **Sizes.** A public key is 1984 bytes (2646 base64url characters) and a signature 3373 bytes (4498 characters). `key_id` keeps its formula, computed over the whole composite public key.
- **Scope.** Every kind uses composite keys, except the `author` of `mls_message`, which stays a fresh Ed25519 key (Section 3, table). This includes the `author` and `new_key` of `key_rotation` and its `new_key_sig`.
- **Separators.** The event format changes, so the event-level separators are replaced. `HMP:EVENT:2`, `HMP:EVENT_SIG:2` and `HMP:KEY_LINK:2` are retired, and new ones are registered; the exact names are an open question (Section 8). Events made under the old separators exist only on retired networks and are never valid on `humanity`.

### 4.2 Size limits

| Events | Today | Proposed | Why |
| --- | --- | --- | --- |
| Default (memory, retraction, key rotation, manifest, attestation, peer hint) | 16384 bytes | 24576 bytes | The largest memory plus about 7.2 KB of composite key and signature |
| `letter` | 65536 bytes | 81920 bytes | The largest letter with eight slots plus the composite signature |
| `key_package` | 16384 bytes (payload ≤ 8192) | 32768 bytes (payload ≤ 16384) | A post-quantum KeyPackage holds two X-Wing keys, an ML-DSA key and two ML-DSA signatures, about 11 KB |
| `mls_message` | 16384 bytes (payload ≤ 11000) | 32768 bytes (payload ≤ 16384) | Each application message carries an ML-DSA signature (3309 bytes) beside a file part of up to 10000 bytes |
| `filter_list` | 262144 bytes | unchanged | Room enough |

### 4.3 Messaging

- **Cipher suite.** `MLS_256_XWING_CHACHA20POLY1305_SHA256_MLDSA65`, as implemented in ts-mls 2.0.0 after the IETF MLS working group's post-quantum cipher suites draft. Its code points are not final.
  - HMP pins the suite by its value in the vectors.
  - If the IETF assigns other values, a later HIP follows them. Messaging is transient, so no stored object depends on the old value.
- **Credential.** The basic credential identity becomes the messaging key's `key_id` (32 bytes) followed by the 16-byte device identifier. The composite key itself (1984 bytes) is not repeated in every leaf.
  - Clients check that the `key_package` event's composite author key hashes to that `key_id`.
  - The event's composite signature is what binds the key package to the person.
- **Contact cards** carry the `key_id` and relays instead of the key. A composite key would make the QR code too dense. The client fetches the key package and checks it against the `key_id`, so relays need a query by `key_id`.
- **Large messages in parts.**
  - A Welcome carries the ratchet tree. With post-quantum leaves (about 6.6 KB each), a chat with more than three or four devices no longer fits in one event.
  - Messages larger than the payload limit are therefore sent in parts. `mls_message` gains `part` and `parts` fields and a message identifier, and receivers reassemble before handing bytes to MLS.
  - Vectors cover reassembly and refusals.
- **Interoperability.** As of 2026-12-03, OpenMLS 0.10.0-rc.1 offers ML-DSA only in its suite ML-KEM-1024 + ML-DSA-87 under its own code point 0x0906, and X-Wing only with Ed25519 (0x004D); mls-rs has an open proposal for the IETF draft's suites; no implementation shares 0xF018 with ts-mls. HIP-0003 requires a second MLS implementation in CI. Whether OpenMLS 0.8.3 (through its libcrux provider), mls-rs or another implementation offers X-Wing with ML-DSA-65 must be checked first. If none does, the interop test covers the closest suite available, and that gap stays open in the HIP status.
- **Existing chats.** MLS cannot change the suite of a group. No chat exists on `humanity`, so the default simply changes.

### 4.4 Letters

- **Encryption.** It stays as it is. The content key needs the recipient part `K_r`, protected by X-Wing (secure while ML-KEM-768 holds) or by the letter code (symmetric).
- **Date lock.** It relies on drand's BLS12-381 threshold signatures, which fall under "pairing-based" in the advisory. If they break, a recipient who has the code could open a letter before its date; nobody else could read it. No public post-quantum time-lock service exists today.
- **Requirement change** (HMP-2 Section 4.8 and HIP-0002 Section 5): creating software MUST describe the date as a lock that relies on the drand network and its cryptography. It MUST NOT promise that a recipient cannot open the letter earlier. The consent screen already states the main risks; this adds one line.
- **Open question.** For letters meant to stay secret for 50 to 100 years, a level-5 KEM (ML-KEM-1024 in a standardized hybrid) may be worth a second slot type. This HIP keeps X-Wing until such a combination is standardized and available in the three implementations.

### 4.5 Releases

- Every release is signed twice:
  - with the hardware `ed25519-sk` key;
  - with an OpenSSH `ssh-mldsa44-ed25519` key (composite ML-DSA-44 + Ed25519; available in OpenSSH 10.5).
- `pnpm release:verify` requires both signatures. `RELEASE_SIGNERS` lists both keys, and both fingerprints are published.
- Hardware tokens do not yet offer ML-DSA. The software key is kept offline and encrypted.

### 4.6 Launch requirement

SPECIFICATION Section 10 gains a requirement: the public network starts only with composite event signatures and the post-quantum messaging suite. This strengthens the specification and removes nothing.

## 5. Compatibility

- **Existing events.** No event exists on `humanity`. Events of earlier test networks were made under separators that this HIP retires, so they can never be confused with new ones.
- **Protocol version.** HMP 2 keeps its name and `version: 2`. The change lands before the first public event, as Draft 3 of HMP-2, with new separators as Section 13 requires for changed formats.
- **The app and the website** create keys only on the device. Keys made before this change are for networks that no longer exist, so no migration of user keys is needed.

## 6. Costs

| | Today | With this HIP |
| --- | --- | --- |
| Public key in an event | 43 characters | 2646 characters |
| Signature | 86 characters | 4498 characters |
| Typical memory event | about 1–3 KB | about 8–10 KB |
| 1 million memories on a Guardian | about 2 GB | about 9 GB |
| Key generation and signing on a phone | under 1 ms | a few milliseconds (ML-DSA-65 in JavaScript) |
| Proof of work | unchanged | unchanged: it hashes the event identifier |
| Chat message with a file part | about 14 KB | about 22 KB |

Storage grows about fourfold for small events. This is the price of signatures that should still mean something in fifty years.

## 7. Work plan

Each step is done when its tests pass in CI; nothing is called implemented before that.

1. **Specification and vectors.**
   - Amend HMP-2 Sections 1, 3, 4.3, 4.8–4.10, 12 and 14, and record it in the CHANGELOG.
   - Vectors for composite keys and signatures: valid, wrong component, swapped components, non-canonical Ed25519, malformed ML-DSA, wrong separator.
   - Vectors for the new size limits and for message parts.
2. **Three implementations of verification.**
   - TypeScript: `@noble/post-quantum` 0.7.1 (ML-DSA) and `@noble/curves`; check the libraries' audit status first.
   - Python: a dependency-free verifier that follows FIPS 204 for ML-DSA verification, like its RFC 8032 Ed25519 code, checked against the NIST ACVP ML-DSA vectors.
   - Rust: the RustCrypto `ml-dsa` or libcrux ML-DSA crate, extending `verifiers/rust` to event signatures.
3. **Node, relay, CLI and website.** Composite keys everywhere, the new limits, query by `key_id`, and the website's key handling and size checks.
4. **App.** Memories, letters (signatures and the date-lock wording), the Guardian, and key storage sizes in Keychain and Block Store.
5. **Messenger.** The new suite, `key_id` credentials, contact cards by `key_id`, messages in parts, the device and file flows re-tested, and the interoperability check of Section 4.3.
6. **Releases.** Two signers in the release tooling and its tests.
7. **Documents.** THREAT_MODEL, SECURITY, HIP-0002 and HIP-0003 statuses, and the README of each package.

## 8. Open questions for the operator

1. **ML-DSA-65 or ML-DSA-87?** Decided 2026-12-03: ML-DSA-65. Level 3 or level 5: an ML-DSA-87 composite is about 1.4 times larger (key 2624 bytes, signature 4691 bytes). CNSA 2.0 requires level 5 for national security systems. The recommendation is **ML-DSA-65**, because every memory pays the size and the composite keeps a second, independent part.
2. **Accept draft MLS code points now?** Decided 2026-12-03: yes. The recommendation is **yes**. Messaging is transient, so a later change costs only a client update.
3. **Separator names.** Decided 2026-12-03: `HMP:EVENT:2Q`, `HMP:EVENT_SIG:2Q` and `HMP:KEY_LINK:2Q`.
4. **Letters.** Decided 2026-12-03: keep X-Wing and the drand lock with honest wording (recommended), or wait for a level-5 hybrid before letters go to `humanity`.

## 9. What this does not solve

- If both ML-DSA and Ed25519 fall, composite signatures fall too. Re-timestamping old commitments under new algorithms (HMP-2 Section 12) remains the long-term answer.
- Metadata: who talks to which relay, when and how much (HMP-2 Section 12).
- The drand date lock, as described in Section 4.4.
- None of this has been audited.

## 10. References

- FIPS 204, Module-Lattice-Based Digital Signature Standard (ML-DSA).
- IETF LAMPS, Composite ML-DSA for use in X.509 PKI and CMS (draft-ietf-lamps-pq-composite-sigs).
- IETF MLS, ML-KEM and Hybrid Cipher Suites for Messaging Layer Security (draft-ietf-mls-pq-ciphersuites).
- IRTF CFRG, X-Wing: general-purpose hybrid post-quantum KEM (draft-connolly-cfrg-xwing-kem).
- NSA advisory and joint NSA/CISA/ONCD statement, 2 December 2026, as reported by Breaking Defense and discussed in F. Valsorda, "What to Make of the NSA Advisory".
