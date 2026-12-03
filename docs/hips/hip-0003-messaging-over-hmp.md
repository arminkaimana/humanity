# HIP-0003: Messaging over HMP (MLS, transient events)

- Status: Proposed (2026-12-03; complete and open for review). Event kinds implemented in TypeScript and Python, holder rules in the node, the messenger in `packages/messenger` used by the app and an example bot, checked on iOS and Android. Interoperability with OpenMLS is tested with suite 3; the post-quantum suite has no second implementation yet
- Type: Protocol and Client
- Created: 2026-12-01
- Requires: HIP-0001, HIP-0002
- Replaces: none (specifies HIP-0002 Section 9; amends HMP-2 Sections 3, 8, 9 and 11)

## 1. Summary

HUMANITY needs a messenger with bots for developers, and HMP is the project's only protocol. This HIP carries **MLS** (RFC 9420), the IETF standard for end-to-end encrypted group messaging, inside HMP events of two new kinds, `key_package` and `mls_message`.

These are **transient events**. Each one carries an expiry date at most 90 days (key packages) or 30 days (messages) after it was created. Relays keep them only until then. Guardians never keep them, and they never enter manifests, archives or timestamps. Conversations never become part of the permanent record.

HMP defines no new cryptography for messaging. MLS provides the encryption, forward secrecy and post-compromise security. HMP provides signed envelopes, proof of work against spam, and any number of independent Relays to carry them.

## 2. Decision

On 2026-12-01 the project operator:

- required a messenger with bots for developers, like Telegram's;
- chose "MLS over HMP" over Matrix, so that HMP stays the only protocol;
- chose to run the project's own server. Renting it is an operator step, and anyone may run another.

## 3. Motivation

- **People install an app for the people they talk to.** Notes and letters are reasons to keep an app; conversations are the reason to install it.
- **One network.** Messages use the same Relays, the same signed envelopes and the same software as memories and letters. Running a Relay is enough to run a messaging server.
- **No account, no phone number.** A person is a key. Contacts are added by QR code or link.
- **Nothing permanent.** Memories are meant to last; conversations are not. Transient kinds keep the two apart in the protocol itself, not only by policy.

## 4. Specification

The normative text is [HMP-2 Section 4.9 and 4.10](../specification/HMP-2.md#49-key_package), with the transient-event rules in Sections 3.7, 8.2 and 9.1. In short:

### 4.1 `key_package`

A person (or a bot) publishes MLS KeyPackages so that others can add them to conversations.

```
{
  "scheme": "hmp-mls-1",
  "cipher_suite": integer 1..65535,
  "key_package": base64url, 1..16384 bytes (an MLS KeyPackage, RFC 9420 Section 10),
  "role": "person" | "bot",
  "relays": [relay URL, ...]  1..5, where the owner reads messages,
  "expires_at": RFC 3339 UTC, later than created_at and at most 90 days after it
}
```

- The author is the person's **messaging key**, a long-lived composite ML-DSA-65 + Ed25519 key (HMP-2 Section 1.3, [HIP-0004](hip-0004-post-quantum-signatures-and-messaging.md)) used for nothing else. Contacts know a person by its `key_id`.
- The MLS credential in the KeyPackage is a basic credential whose identity begins with the 32-byte `key_id` of the author key. Clients MUST check this before using a KeyPackage and MUST ignore KeyPackages whose credential names another key. Validity cannot check it, because validity does not parse MLS.
- `role` is the author's own claim. Clients MUST show `bot` members as bots (Section 6).
- The cipher suite is 0xF018, `MLS_256_XWING_CHACHA20POLY1305_SHA256_MLDSA65`: X-Wing (ML-KEM-768 + X25519) for HPKE and ML-DSA-65 for signatures, so that recorded conversations resist later decryption and members cannot be impersonated with broken elliptic curves ([HIP-0004](hip-0004-post-quantum-signatures-and-messaging.md) Section 4.3). 0xF018 is the private-use code point of ts-mls; HMP follows the IETF's final code point when one is assigned. Suites 1 and 3 are no longer published by HUMANITY clients.

### 4.2 `mls_message`

Every MLS message (Welcome, Commit, Proposal, application message) travels as one `mls_message`.

```
{
  "scheme": "hmp-mls-1",
  "mailbox": 64 lowercase hex characters,
  "payload": base64url, 1..11000 bytes (an MLSMessage, RFC 9420 Section 6),
  "expires_at": RFC 3339 UTC, later than created_at and at most 30 days after it
}
```

- Each `mls_message` is signed with a **fresh key** used for nothing else, and `prev` is `null`. A Relay therefore cannot link messages by author.
- Application messages MUST be MLS PrivateMessages. Clients SHOULD pad them to a multiple of 256 bytes.
- **Mailboxes** say where to look without naming a group or a person:
  - Group mailbox for an epoch: `mailbox = HEX(MLS-Exporter("HMP mailbox 2", "", 32))`. It changes with every epoch. Messages of an epoch, including the Commit that ends it, go to that epoch's mailbox. Members keep reading the previous epoch's mailbox until its messages expire.
  - Welcome mailbox: `mailbox = HEX(domain_hash("HMP:MAILBOX:2", KeyPackageRef))`, where KeyPackageRef is the reference of the KeyPackage used to add the new member (RFC 9420 Section 5.2). Whoever published a KeyPackage reads the mailboxes of its references.

### 4.3 Transient events

`key_package` and `mls_message` are **transient kinds**:

- A Relay MUST NOT serve or list a transient event after its `expires_at`, and SHOULD delete it within one day after that.
- Guardians MUST NOT keep transient events. Transient events MUST NOT appear in manifests, archives, timestamp commitments, `holds` attestations or identifier lists used to compare copies.
- A Relay MAY refuse a transient event whose `expires_at` is already past.
- Expiry is a holder rule, not a validity rule: an expired event stays valid, like any signed object.

### 4.4 Relay interface

`GET /v2/events` gains `mailbox=` (up to 50 comma-separated mailboxes). Relays that accept messages announce their minimum difficulty for both kinds in `/v2/info`, as for any kind. The recommended difficulty for `mls_message` is 8, low enough for chat on a phone.

## 5. Contacts

A **contact card** is a client format, not an HMP event:

```
humanity://contact/{base64url(JCS({ "v": 2, "id": key_id of the messaging key, "relays": [relay URL, ...] }))}
```

It is shown as a QR code or shared as a link. Display names are chosen by whoever saves the contact and never leave their device. The card carries the 64-hex-character `key_id`, not the 1984-byte composite key, so that its QR code stays readable. To start a conversation, a client fetches the contact's newest unexpired `key_package` events by `author_id` from the listed Relays, checks that their author key has that `key_id`, checks the credential, creates an MLS group, and sends the Welcome to the Welcome mailbox.

Directories of short handles are optional services on Relays that choose to offer them. They are not part of this HIP.

### 5.1 Several devices per person

A person is one messaging key; each of their devices is a separate MLS member. No HMP event changes:

- The basic credential of a key package is the `key_id` of the messaging key followed by a **device identifier** of 16 random bytes (48 bytes in all). A credential of the `key_id` alone (32 bytes) remains valid and means a member without device identifiers. The `key_package` event is signed by the messaging key, so the credential and the event author still name the same key.
- To add a person, a client adds the newest unexpired key package of **each device** of that key. A person who starts a conversation adds their own other devices too. Clients show the members of a conversation by messaging key, so the devices of one person appear as one member, and a message from another device of the same key is shown as the person's own.
- **New devices.** The committer looks, at most every few hours, for key packages of the members' keys from devices that are not in the conversation yet, and adds them.
- **Retiring a device.** A device can announce in a conversation that another device of the same messaging key is retired (an application message `retire` with the device identifier). Members ignore such a message from a different key. A retired device no longer counts for the choice of committer, and the committer removes it. The committer also removes a device whose key packages have all expired while the same key publishes key packages from another device.
- **Leaving** is per person: when one device leaves, the person's other devices drop the conversation as well, and the committer removes all of that key's devices.
- **Restored copies.** A device's state restored from a backup onto another installation becomes a new device with a new identifier: it drops the old device's key packages, retires the old device in each conversation (one message from the restored state, protected by the MLS reuse guard, RFC 9420 Section 6.3.1), keeps the history, and waits to be added as the new device. If the old device is still running, it is removed.
- The messaging key reaches a person's devices through the platform's end-to-end encrypted key store or the app's encrypted transfer file (HIP-0002 Section 6). It never enters HMP.

The number of devices a key publishes key packages for is visible to anyone who reads that key's key packages.

### 5.2 Files

Photos and other files travel inside MLS, as application messages like text, so they need no new HMP kind and Relays see only `mls_message` events of the usual sizes:

- First the bytes in `parts` binary application messages, each `0xF1 || id (16 bytes) || index (uint16, big endian) || up to 10000 bytes`. JSON payloads start with `{`, so the first byte tells the two apart.
- Then a JSON header: `{ "v": 1, "type": "file", "id": 32 hex, "name", "mime", "size", "parts", "sha256": 64 hex, "caption", "width"?, "height"? }`. Sent last, it lets receivers show the message once, complete.
- A receiver keeps the parts, joins them when the header and every part have arrived, and shows the file only if its SHA-256 matches. Names are shown without paths or control characters; an unknown media type is shown as a plain file.
- A file is at most 32 parts (320000 bytes). Clients make photos smaller before sending. Files expire on Relays with the messages that carry them.

Each part is one more event on the Relay, counted by its rate limits like any message, and each carries its own proof of work. In the app's debug build on a simulator, a photo of about 180 KB took about 40 seconds to send; most of it is that work, done in JavaScript.

## 6. Bots

- A bot is an ordinary MLS member with its own messaging key and `role: "bot"` key packages. It reads and writes through any Relay with the same HMP and MLS libraries as the app. A bot SDK and the `humanity` node software will make this a few lines of code.
- Clients MUST show in every conversation that a bot is a member and can read everything sent there, and MUST show it again whenever a bot is added.
- Bots cannot publish memories or seal letters on anyone's behalf. A bot that offers to do so asks the person to do it in their own app.
- A bot that claims to be a person cannot be detected by the protocol. Clients show the role a key claimed and let people remove any member.

## 7. Client requirements

1. Generate MLS keys on the device and keep MLS state there. Never copy MLS state to another device or installation: each device is its own member (Section 5.1). The messaging key is generated on the person's first device and may be carried to their other devices only end-to-end encrypted.
2. Sign every `mls_message` with a fresh key. Never reuse the messaging key, a memory key or a letter key for messages.
3. Let people block a member: their messages are no longer shown, chats with only them are left, and new chats with only them are ignored. Blocking stays on the device and is not announced (app store rules for user-generated content).
4. Publish key packages only to Relays the person chose. Read mailboxes only from them.
5. Use MLS PrivateMessages for content. Never put names, phone numbers or any readable content outside the MLS ciphertext.
6. Label the messenger "not audited" until the MLS implementation and the client have been independently reviewed.

## 8. Implementations

- **MLS library.** The app uses `ts-mls` 2.0.0 (MIT, pure TypeScript). It reportedly passes the RFC 9420 interoperability vectors on Node.js and on Hermes, so it runs inside the React Native app without native code. It has not been independently audited; advisory GHSA-gwp3-968w-m7gv (a removed member could keep reading) was fixed in 1.6.4.
- **Second implementation.** OpenMLS (Rust), audited by SRLabs (report dated 2026-03-03), is the second implementation. `packages/messenger/test/interop.test.ts` drives an OpenMLS 0.8.3 member (`tools/mls-interop`) against ts-mls with classical suite 3, because OpenMLS has no ML-DSA suite yet (its closest is X-Wing with Ed25519): each creates a group the other joins, messages go both ways, commits that add and remove members are processed by the other implementation, and both derive the same `HMP mailbox 2` secret. CI builds the OpenMLS member and runs these tests on every change. The post-quantum suite itself is not yet checked against a second MLS implementation; that gap stays open until one supports X-Wing with ML-DSA-65.
- **HMP envelopes.** The two kinds are validated by the TypeScript implementation and the Python reference verifier, with vectors in `events.json` and `messaging.json`.
- **Messenger.** `packages/messenger` implements this HIP for the app and for bots, with cipher suite 0xF018. Because Hermes has no WebCrypto, HPKE uses hpke-js with its X-Wing KEM (`@hpke/hybridkem-x-wing`), and HMAC, HKDF and random bytes come from `@noble/hashes`. A test checks interoperability with ts-mls's standard implementation of the same suite, and the app was checked in the iOS Simulator against a local relay and the example bot. MLS messages longer than 16384 bytes, such as Welcomes that carry post-quantum leaves, travel in parts (HMP-2 Section 4.10).
- **Who commits.** One device commits: the one at the lowest leaf of the tree whose person has not announced leaving and which is not retired (at first the creator). Every member computes the same answer from the same state, so concurrent commits cannot happen. That member adds and removes members. Leaving is an application message ("leave"), after which the leaver drops the group's secrets; the committer then removes the leaver with an ordinary Remove. If the committer leaves, the next member takes over. MLS does not let a committer remove itself inline, which this rule respects.
- **Key packages are used once.** When a Welcome uses a key package, the messenger publishes a replacement at once, senders take the newest unexpired key package, and the used one's private key is deleted two days later (a grace period for someone who fetched it at the same moment), so a captured Welcome cannot be opened afterwards.
- **Notifications** come from the phone asking its Relay in the background, as often as the system allows; no push service sees anything. Notifications never show message text.
- **Files** follow Section 5.2 and are tested in `packages/messenger/test/files.test.ts`. The app makes photos at most 1600 points on the longest side (JPEG) and sends other files up to the limit; received photos are shown in the conversation and any file can be passed to the system share sheet.
- **Several devices** follow Section 5.1 and are tested in `packages/messenger/test/devices.test.ts`: a person's devices joining together, devices added later, a retired device removed, a copy restored from backup becoming a new device with its history, leaving with every device, and taking the messaging key from a transfer file. The app keeps the messaging key in the synced key store and an installation identifier that is never backed up.
- **Simplifications of the first version.** Each messenger uses one Relay. Files are limited to 320000 bytes; there are no voice notes or videos. If the committer stays offline, a member who left or a retired device remains in the group (able to receive ciphertext it can no longer decrypt) until the committer returns; if the committer was a device lost after its last backup and the conversation changed since that backup, nobody commits in that conversation any more.

## 9. Security and privacy

| Risk | Response | What remains |
| --- | --- | --- |
| Reading messages | MLS end-to-end encryption, forward secrecy and post-compromise security | A compromised device reads what it can decrypt |
| Harvest now, decrypt later | Messages expire from Relays after at most 30 days and are never archived; the X-Wing suite resists decryption by a quantum computer or a break of X25519 | A Relay or observer that keeps copies against the rules keeps ciphertext, protected while ML-KEM-768 holds |
| Linking messages to people | Fresh author key per message; mailboxes derived from MLS secrets, changing every epoch | A Relay sees the connection that submits and reads, the times, the sizes and which mailboxes one connection reads |
| Linking key packages to people | Key packages are signed by the messaging key so contacts can find them | Anyone who knows a messaging key can see when its owner publishes key packages and which Relays they read |
| Spam | Proof of work, Relay rate limits; a conversation needs a Welcome, so strangers cannot write into a group | Anyone with a contact card can start a conversation with its owner; clients show requests from unknown keys separately |
| Bots | Shown as members; role shown; removable | A bot reads everything in its conversations, by design |
| Relay refuses or loses messages | Several Relays per person; MLS detects gaps | Messages on a Relay that disappears are lost |
| Unaudited implementation | Labeled "not audited"; interoperability tests against audited OpenMLS | Bugs in `ts-mls` or the client |

Principle 13 is unchanged: conversations never enter the permanent archive. HMP-2 Section 11 is amended to say how transient kinds carry them.

## 10. Compatibility

- Existing events keep their bytes and meaning. Implementations that do not know the new kinds reject them as unknown, as before.
- Guardians running older software already refuse unknown kinds, so they never keep transient events.
- Relays that accept messages announce it with `min_difficulty` entries for the new kinds.

## 11. Test vectors

`tests/protocol-vectors/v2/events.json` has valid `key_package` and `mls_message` events and invalid ones, each breaking one rule. The TypeScript implementation and the Python verifier agree on all of them. The KeyPackage and MLSMessage bytes in these vectors are random, because validity does not parse MLS. MLS itself is covered by the RFC 9420 vectors that both MLS implementations pass.

The relay rules of Section 4.3, the app and a bot exchanging messages through a Relay, and interoperability between `ts-mls` and OpenMLS are implemented and tested. Before this HIP becomes Final, it still needs review by others and conversations between people on real devices.

## 12. Open questions

- Larger files (voice, video): a transient blob kind with its own size limit and proof of work per byte, or links to storage the sender chooses.
- Push notifications without a central push service, or with a Relay-run one that sees only mailboxes.
- A committer that never returns: handing the role over after a long silence without a second source of truth for who is silent.
- Handle directories and how clients choose among them.
- The IETF's final code point for the post-quantum suite, and interoperability tests of that suite with a second MLS implementation.
