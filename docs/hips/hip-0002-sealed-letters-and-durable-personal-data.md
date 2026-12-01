# HIP-0002: Sealed letters in HMP and durable personal data

- Status: Draft
- Type: Protocol and Client
- Created: 2026-12-01
- Requires: HIP-0001
- Replaces: none (amends HIP-0001 Sections 6 and 9 and HMP-2 Sections 0 and 11)

## 1. Summary

HUMANITY has one protocol, HMP, and everything the project carries between people goes through it. This HIP adds **sealed letters**: end-to-end encrypted HMP events addressed to specific people. A letter opens only after a chosen date and only for its recipients. Letters live in the network instead of on one phone. Personal notes stay outside HMP, but they are kept in the person's own cloud storage so that losing a phone loses nothing. A note can become a letter or part of one.

## 2. Decision

The project operator decided this on 2026-12-01 (translated from Russian):

- "a phone is a brick that can be broken or lost, and with it all notes and letters are lost. Notes must be stored in iCloud on Apple or Google Drive on Android."
- "A note must be able to become a letter or part of one."
- "a letter is needed so that it can be sealed, and it must be in the network and wait for its address over time, not be kept on a phone that can be lost tomorrow."
- On the question of putting only a fingerprint of the letter in HMP: "note that this project has only one protocol, and it is HMP, and everything goes through it; over time we will watch over its safety and strengthen its security."

Before deciding, the operator was told the risks in Section 7: encrypted letters in a permanent public archive cannot be deleted, can become readable if the cipher breaks during the letter's lifetime, and reveal some metadata. Accepting these risks **weakens principle 13** of the specification and reverses the HIP-0001 removal of sealed messages from the archive. The weakening is recorded in the specification changelog as approved by the operator.

## 3. Motivation

- **Durability.** A letter written for a child's 18th birthday must survive the loss of the writer's phone, and very possibly the writer. A copy held only on one device fails exactly the people the feature is for.
- **One network.** Letters are copied by the same Relays and Guardians as memories and proven in time by the same OpenTimestamps commitments. They need no second storage system with its own operator.
- **A tool people use.** Notes alone do not make people install an app. Letters to people they love, and later conversations with them (Section 9), do.

## 4. Specification: the `letter` kind (proposed normative text)

This section becomes part of HMP-2 Section 4 once it is implemented in TypeScript and checked by a second implementation with shared test vectors (Section 10). Until then letters are not valid HMP events, and Relays reject the kind as unknown.

### 4.1 Body

```
{
  "scheme": "hmp-letter-1",
  "open_after": RFC 3339 UTC,
  "timelock": { "beacon": "drand-quicknet", "chain_hash": 64 hex, "round": integer, "ciphertext": base64url },
  "slots": [ slot, ... 1..16 ],
  "payload": base64url
}

slot = { "type": "key",  "kem": "x-wing", "enc": base64url, "wrapped": base64url }
     | { "type": "code", "kdf": "scrypt-n17-r8-p1", "salt": base64url, "wrapped": base64url }
```

- `open_after` is public. It equals the start time of the drand `round` (rounded down to the second) and is later than `created_at`.
- `slots` are in random order and carry no recipient identifiers.
- The event-level size limit for `letter` is 65536 bytes of JCS (HMP-2 Section 3.3 gains this exception). `payload` is padded (Section 4.3), so its length reveals only a size class.

### 4.2 Keys and encryption

```
K_t       = 32 random bytes        # opened by time
K_r       = 32 random bytes        # opened by being a recipient
K         = HKDF-SHA256(ikm = K_r || K_t, salt = event-independent zero bytes,
                        info = "HMP:LETTER_KEY:1", L = 32)
payload   = XChaCha20-Poly1305(K, nonce = 24 random bytes, plaintext = pad(JCS(letter_content)),
                               aad = UTF8("HMP:LETTER:1") || 0x00 || UTF8(network) || open_after)
timelock  = tlock(K_t, drand quicknet round)           # age format, drand's tlock specification
slot.key  = X-Wing encapsulation to the recipient's letter key; the shared secret wraps K_r with
            XChaCha20-Poly1305 (aad "HMP:LETTER_SLOT:1")
slot.code = scrypt(code, salt, N = 2^17, r = 8, p = 1) wraps K_r with XChaCha20-Poly1305
            (aad "HMP:LETTER_SLOT:1")
```

- **Recipient key slots.** A person who uses the app has a letter key: an X-Wing key pair (ML-KEM-768 combined with X25519, draft-connolly-cfrg-xwing-kem) kept in the platform key store and backed up to their cloud keychain. Breaking a slot needs both ML-KEM-768 and X25519 broken.
- **Code slots** let a letter wait for someone who has no key yet, such as a child or a grandparent without the app. The writer gets a one-time code of 25 Crockford base32 characters (125 bits) to print, keep with a will, or hand over. Whoever presents the event and the code after `open_after` can read the letter. The letter link `humanity://letter/{event_id}#{code}` carries both.
- **The writer** is always given a key slot for their own letter key, so that they can reread and resend the letter from any of their devices. The writer's app also keeps `K_t` in the writer's encrypted cloud storage. The writer can therefore open their own letter early, and can release the time lock themselves if the beacon stops (Section 7).
- **Time lock.** Before `open_after`, nobody can compute `K`: recipients lack `K_t`, and the beacon network never sees `K_r`. After `open_after` the drand beacon for `round` is public, anyone can recover `K_t`, and only holders of a slot can recover `K_r`.

### 4.3 Content and padding

```
letter_content = {
  "to": text 1..120,                      # how the writer addresses the recipient, e.g. "Anna"
  "from": text 1..120 | null,             # how the writer signs
  "body": multiline text 1..20000,
  "language": BCP 47 tag,
  "written_at": RFC 3339 UTC
}
pad(x) = x || 0x80 || 0x00 ... up to the next size class: 1024, 2048, 4096, 8192, 16384, 32768 bytes
```

The content is a private object. It is never shown to anyone but the writer and the recipients, and the protocol never parses it.

### 4.4 Authorship and linkability

- Creating software MUST sign each letter with a fresh author key that is never used for anything else. The event therefore does not link letters to one another or to the writer's public memories.
- `prev` MUST be `null`.
- The proof of work and the network rules of HMP-2 Section 3 apply unchanged. The recommended difficulty is that of memories.

### 4.5 Retraction

A writer MAY retract a letter with a `retraction` signed by the letter's author key. The app keeps that key in the writer's encrypted cloud storage for this purpose. As with memories, a retraction asks holders to stop serving the letter but cannot force them. The app MUST say this before sealing.

### 4.6 Finding letters

A recipient learns about a letter by the letter link, by a message from the writer (Section 9), or by scanning. In a scan, the app tries its letter key against the key slots of letter events whose `open_after` has passed. Scanning reveals nothing to Relays beyond normal downloads.

## 5. Client requirements

The current HMP-2 Section 10.2 safeguards apply, adapted for letters:

1. Before sealing, show plainly:
   - The letter will be stored encrypted in a public network.
   - Copies may be kept indefinitely by people the writer does not know, and it cannot be deleted.
   - It is protected by encryption that may weaken over the decades. Nobody can guarantee that it stays unreadable or that it is kept.
   - Its opening date and approximate size are visible.
2. Obtain explicit confirmation, then hold the sealed event on the device for the withdrawal window (default 24 hours) before sending it.
3. Never seal a letter automatically, and never let an AI agent or integration seal one without a separate confirmation.
4. Never put a recipient's name, contact or any other personal field outside the encrypted payload.

## 6. Personal data outside HMP: notes in the person's cloud

Notes are not HMP events. They are kept in the person's own cloud: iCloud on Apple devices, Google Drive's application data folder on Android, or a folder the person chooses on computers.

- Notes are encrypted on the device with XChaCha20-Poly1305 before upload. The key lives in the platform's synced keychain (iCloud Keychain, Android Block Store), so a new or replacement device recovers everything after signing in, and the cloud provider cannot read the notes.
- The device copy is a working cache; the app works offline and syncs when it can.
- A note can be turned into a letter or attached to a letter being written; the letter then carries a copy of the text. The note itself stays private.
- Export to plain files remains available.

## 7. Security and privacy

| Risk | Response | What remains |
| --- | --- | --- |
| Harvest now, decrypt later | Recipient slots use the hybrid X-Wing KEM; content uses a 256-bit symmetric key. A letter is readable early only if X-Wing, scrypt or XChaCha20-Poly1305 fails | A future break of these primitives exposes every archived letter, permanently, to everyone holding a copy |
| Time lock broken | The time lock (BLS12-381 pairings) only stops recipients opening early. Breaking it, including by a quantum computer, does not reveal letters to non-recipients | Recipients could open early |
| Beacon network stops | The writer keeps `K_t` in their cloud and can release it. Future HIPs may add more beacons | If both the beacon network and the writer's copy of `K_t` are gone, the letter never opens |
| Code guessing | 125-bit code and scrypt at N = 2^17 | A code written down and found by someone else opens the letter |
| Deletion requests and laws | Retraction, tombstones, holders' own policies | Copies made by others cannot be recalled |
| Metadata | Fresh author key per letter, no recipient identifiers, padded sizes | The opening date, the size class, the claimed creation time and the connection that published it are visible to the Relay |
| Abuse of encrypted storage | Proof of work, Relay rate limits and size limits; Relays and Guardians MAY refuse letters entirely | Holders cannot inspect content; the legal-only content check cannot run on ciphertext |
| Unaudited post-quantum code | `@noble/post-quantum` is designed for auditing but had not been independently audited on 2026-12-01 | Until audited, the letter feature is labeled "not audited" like the rest of the software |

Principle 13 changes from "Private data never enters the public archive" to an explicit exception for letters sealed under this HIP: "...except sealed letters (HIP-0002), which enter only end-to-end encrypted, without recipient identifiers, and only with the writer's informed consent."

## 8. Compatibility

- Existing events keep their bytes and meaning. Implementations that do not know `letter` reject it as an unknown kind, as before.
- Relays and Guardians that accept letters announce it in `/v2/info` with a `letter` entry in their kind policy. Keeping letters is voluntary, like keeping anything (principle 12).
- The app's current device-only letters migrate into sealed letters when the writer chooses. They are never sealed automatically.

## 9. Messaging: MLS over HMP (direction decided, not yet specified)

The operator requires a messenger with bots for developers, like Telegram's. On 2026-12-01 the operator chose **MLS over HMP**, keeping HMP the project's only protocol. The alternative, Matrix for conversations, was rejected because it would be a second protocol.

The direction, to be specified in a later HIP with test vectors before any messaging code ships:

- **Cryptography is MLS** (RFC 9420), the IETF standard for end-to-end encrypted group messaging, with forward secrecy and post-compromise security. HMP defines no new cryptography for messaging. Candidate implementations:
  - `ts-mls` in TypeScript;
  - OpenMLS or AWS `mls-rs` in Rust, through native bindings.
  The choice depends on review status and interoperability tests between two of them.
- **Transport is HMP.**
  - MLS messages, Welcome messages and KeyPackages travel as signed HMP events of new short-lived kinds.
  - Relays that accept them keep them only until delivery or for a short retention period, at most 30 days. Guardians never keep them, and they are never part of manifests, archives or timestamps. This is a stronger rule than for letters: conversations never enter the permanent archive.
  - Events carry no readable group or member identifiers. Recipients fetch by short-lived mailbox tags derived from MLS secrets.
- **Identity.**
  - A person's messaging key is separate from their memory and letter keys.
  - Contacts are added by QR code, link, or a short handle registered on a Relay that offers a directory. No phone number or email is required.
- **Bots** are ordinary MLS group members with their own keys.
  - A developer runs a bot with an open SDK and the `humanity` node software, against any Relay.
  - The app shows clearly in every conversation that a bot is a member and can read the conversation.
  - Bots cannot publish memories or seal letters on anyone's behalf.
- **The project's own server** runs a Relay with messaging enabled. Renting it is an operator step; anyone may run another.

## 10. Test vectors

These are required before this HIP can become Final:

- `letters.json`, covering:
  - valid letters with key slots and code slots;
  - invalid bodies, one broken rule each;
  - decryption of the content with fixed keys, nonces and drand signatures;
  - padding.
- The vectors must be reproduced by the TypeScript implementation and by a second implementation. Validity is reproduced by the Python verifier. Decryption of X-Wing slots needs an independent ML-KEM implementation, for example liboqs or an independent X-Wing implementation.

## 11. Open questions

- More than one time-lock beacon, or threshold escrow of `K_t` among Guardians the writer chooses.
- Re-encrypting long-lived letters under newer algorithms. This works only for the writer and recipients who hold the keys. It produces new events, while old ciphertexts remain where they were copied.
- Whether Guardians should prefer or avoid letters when choosing segments.
- Messaging: event kinds, mailbox tags, retention, directory and bot SDK (Section 9, a later HIP).
