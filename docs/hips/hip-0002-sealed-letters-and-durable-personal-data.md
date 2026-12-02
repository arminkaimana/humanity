# HIP-0002: Sealed letters in HMP and durable personal data

- Status: Proposed (implemented in TypeScript; validity and key schedule reproduced in Python; opening reproduced in Rust with independent libraries; Final awaits the operator's review and HIP-0001)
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

## 4. Specification: the `letter` kind

The normative text is [HMP-2 Section 4.8](../specification/HMP-2.md#48-letter); it is not repeated here. In short:

- **Two keys.** A letter is encrypted with a key derived from two halves. `K_t` is time-locked with drand's tlock to the quicknet round of the opening date. `K_r` is wrapped once for every slot.
- **Key slots** use X-Wing, which combines ML-KEM-768 with X25519, for people who have a letter key. The writer always gets one of these slots.
- **Code slots** use a 30-character letter code (150 bits) for people without a key yet: a child, or a grandparent without the app. The code can be printed, kept with a will or handed over, and the link `humanity://letter/{event_id}#{code}` carries both.
- **Unlinkable.** Each letter is signed with a fresh author key, `prev` is always `null`, no slot names its recipient, and sizes are padded.
- **Retraction.** The writer keeps the letter's author key and `K_t` in their encrypted cloud storage. They can therefore retract the letter, open it early, or release it if the beacon stops. A retraction asks holders to stop serving the letter, but cannot force them.
- **Finding letters.** A recipient finds a letter by its link, by a message from the writer, or by trying their letter key against letters whose opening date has passed.

Implemented in `packages/protocol/src/v2/letter.ts`. The time lock is supplied by the caller, so the protocol package itself makes no network requests.

The app (`apps/mobile`) seals, holds, sends, retracts, receives and opens letters (`src/logic/sealed.ts`, `src/logic/timelock.ts`). It fetches beacons from several public drand endpoints and verifies each against the quicknet public key before use. Retraction uses the existing `retraction` kind, signed with the letter's own author key.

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

Notes are not HMP events. They are kept in the person's own cloud through the phone's own mechanisms, with nothing to sign in to inside the app:

- **Apple devices: iCloud.** Notes are synced through the app's iCloud Drive container, one file per note, encrypted on the device with XChaCha20-Poly1305 so that Apple cannot read them. Deletions leave encrypted tombstones; a note changed on two devices keeps both versions. The person turns it on with one tap; iCloud itself is switched on in the phone's settings.
- **Android: the phone's backup to the person's Google account.** The personal database (notes, letters, chats) is part of Android's Auto Backup, which Google encrypts end to end with the screen lock. The app's backup rules send it only when that encryption is available, and leave out the public Guardian copy and the device's secure storage. A new phone set up from the backup gets everything back. This is a daily backup restored when a phone is set up, not a live sync between two phones.
- **Keys follow the person.** The notes key, its recovery code and the letter key are kept in the platform's synced key store as well as on the device: iCloud Keychain on Apple devices, Block Store on Android, both end to end encrypted by the platform (`apps/mobile/modules/humanity-keys`). A new iPhone signed in to the same Apple ID opens the notes in iCloud by itself.
- **The recovery code is optional.** The notes key is also wrapped in the cloud under a key derived by HKDF-SHA256 from a 30-character recovery code (150 bits). It is needed only without iCloud Keychain, or to open the notes on a phone of another platform; Apple's and Google's clouds are not connected. Implemented in `apps/mobile/src/logic/cloudNotes.ts`.
- The device copy is a working cache; the app works offline and syncs when it can.
- A note can be turned into a letter or attached to a letter being written; the letter then carries a copy of the text. The note itself stays private.
- Export to plain files remains available.

## 7. Security and privacy

| Risk | Response | What remains |
| --- | --- | --- |
| Harvest now, decrypt later | Recipient slots use the hybrid X-Wing KEM; content uses a 256-bit symmetric key. A letter is readable by others only if X-Wing, XChaCha20-Poly1305 or the 150-bit letter codes fail | A future break of these primitives exposes every archived letter, permanently, to everyone holding a copy |
| Time lock broken | The time lock (BLS12-381 pairings) only stops recipients opening early. Breaking it, including by a quantum computer, does not reveal letters to non-recipients | Recipients could open early |
| Beacon network stops | The writer keeps `K_t` in their cloud and can release it. Future HIPs may add more beacons | If both the beacon network and the writer's copy of `K_t` are gone, the letter never opens |
| Code guessing | 150-bit random codes (about 2^75 work even for a quantum search) | A code written down and found by someone else opens the letter |
| Deletion requests and laws | Retraction, tombstones, holders' own policies | Copies made by others cannot be recalled |
| Metadata | Fresh author key per letter, no recipient identifiers, padded sizes | The opening date, the size class, the claimed creation time and the connection that published it are visible to the Relay |
| Abuse of encrypted storage | Proof of work, Relay rate limits and size limits; Relays and Guardians MAY refuse letters entirely | Holders cannot inspect content; the legal-only content check cannot run on ciphertext |
| Unaudited post-quantum code | `@noble/post-quantum` is designed for auditing but had not been independently audited on 2026-12-01 | Until audited, the letter feature is labeled "not audited" like the rest of the software |

Principle 13 changes from "Private data never enters the public archive" to an explicit exception for letters sealed under this HIP: "...except sealed letters (HIP-0002), which enter only end-to-end encrypted, without recipient identifiers, and only with the writer's informed consent."

## 8. Compatibility

- Existing events keep their bytes and meaning. Implementations that do not know `letter` reject it as an unknown kind, as before.
- Relays and Guardians that accept letters announce it in `/v2/info` with a `letter` entry in their kind policy. Keeping letters is voluntary, like keeping anything (principle 12).
- The app's earlier device-only letters migrate into sealed letters when the writer chooses ("Seal into the network"). They are never sealed automatically.

## 9. Messaging: MLS over HMP (specified in [HIP-0003](hip-0003-messaging-over-hmp.md))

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

The letter cases are in two files:

- `tests/protocol-vectors/v2/events.json` has two valid letters and 19 invalid ones, each breaking one rule.
- `tests/protocol-vectors/v2/letters.json` has the key derivations, codes, round times, padding, opening by key and by code, and the refusals.

Coverage by implementation:

- **TypeScript** reproduces everything, including opening. It uses a real drand beacon, round 1000000.
- **The Python verifier**, standard library only, reproduces everything except opening: validity, the HKDF key schedule, codes, rounds and padding.
- **The Rust letter opener** in `verifiers/rust` reproduces codes, the key schedule, opening by key and by code, and every refusal, including a letter whose round is not yet public. It shares no code with the TypeScript implementation: X-Wing, XChaCha20-Poly1305 and HKDF come from RustCrypto, and the time lock from tlock-rs (`tlock_age`) instead of tlock-js. CI runs it on every change.

The condition for Final named here earlier, opening reproduced by a second implementation with an X-Wing and a tlock implementation other than the ones TypeScript uses, is met. Moving to Final is left to the operator's review, and to HIP-0001, which this HIP requires and which is still a Draft.

The tlock ciphertexts in the vectors cannot be made deterministic. They are recorded once in `packages/protocol/scripts/recorded-timelocks.json` and replayed, so `pnpm vectors` stays reproducible.

## 11. Open questions

- More than one time-lock beacon, or threshold escrow of `K_t` among Guardians the writer chooses.
- Re-encrypting long-lived letters under newer algorithms. This works only for the writer and recipients who hold the keys. It produces new events, while old ciphertexts remain where they were copied.
- Whether Guardians should prefer or avoid letters when choosing segments.
- Messaging: event kinds, mailbox tags, retention, directory and bot SDK (Section 9, a later HIP).
