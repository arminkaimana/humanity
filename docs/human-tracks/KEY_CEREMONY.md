# Key Ceremony Guide

**Status:** Draft, Milestone 0. The `humanity` CLI commands referenced here are **planned**, not implemented. Until they exist and have been reviewed, use an audited, maintained tool that implements Ed25519 (RFC 8032), and record which tool and version was used.

Applies to every HMP role key: publisher, Witness, moderation operator, suppression signer, curator, context editor, partner approver, and release signing keys. It does **not** apply to author keys and family keys, which users create in their own browser and which the project never handles.

Related: [SECURITY.md](../../SECURITY.md) (key handling rules), [GOVERNANCE.md](../../GOVERNANCE.md), [PROTOCOL.md](../../PROTOCOL.md) Section 1.3.

## 1. Key format reminder

- Ed25519. The secret key is the 32-byte seed; the public key is 32 bytes.
- Both are written in base64url without padding (43 characters).
- `key_id = HEX(SHA256(UTF8("HMP:KEY_ID:1") || 0x00 || public_key_bytes))` — 64 lowercase hex characters.
- The `key_id` is the fingerprint that is published and compared.

## 2. Principles

1. One key per role, per network, per holder. Never reuse a key.
2. The secret key is generated where it will live: inside a hardware device, or on an offline machine.
3. The secret key never touches a networked machine, a repository, CI, chat, email or cloud storage.
4. At least two people take part: the key holder and a witness to the ceremony (for organizational keys, ideally someone from a different team). For a Witness key, the ceremony witness must not be from another Witness operator or the publisher.
5. Every step is written down in a ceremony record (Section 8).

## 3. Choosing a method

| Method | When | Notes |
| ------ | ---- | ----- |
| **Hardware-backed** (HSM, or a hardware security key that supports Ed25519 signing of arbitrary data) | Preferred for publisher and Witness keys | The key is generated inside the device and cannot be exported. Confirm the device supports raw Ed25519 signatures over arbitrary bytes, because HMP signs `domain_input(SEP, data)`. Backup requires a second device or a vendor-supported wrapped backup. |
| **Offline machine** | Acceptable for all roles; often simplest for moderation, curator and context-editor keys | A dedicated computer that has never been, and will never be, connected to a network after setup, booted from verified media. |

## 4. Preparation

- [ ] Ceremony date, location, participants recorded.
- [ ] Role, network (`network_id`) and intended epoch recorded.
- [ ] For offline method: a computer with networking hardware disabled or removed; operating system installed from media whose checksum was verified; the `humanity` CLI or chosen audited tool copied in on removable media and its signature or checksum verified.
- [ ] Two (or more) encrypted backup media prepared (Section 6).
- [ ] Removable media for exporting the **public** key only.
- [ ] Paper and pen for the record.

## 5. Generation

### 5.1 With the planned CLI (offline machine)

```
humanity key generate --role witness --network <network_id> --out witness.key
humanity key show-public witness.key
```

(Planned command names; the final names will be in `humanity --help`. Section 24 of the specification lists `humanity author new-key` and `humanity lineage new-key` for users; role-key commands are to be added under the CLI's governance tooling.)

The output shows the public key (base64url) and the `key_id`.

### 5.2 With a hardware device

Follow the device's documented procedure to generate an Ed25519 key inside the device. Export the public key. Compute the `key_id` with a verifier on a separate machine:

```
humanity key id --public-key <base64url>
```

or with the Python reference verifier in `verifiers/python` once available.

### 5.3 Checks

- [ ] Sign a random test string that does not begin with any registered HMP domain separator (so the signature can never be mistaken for a protocol object) and verify it with an independent implementation (for example the Python verifier), to confirm the key works and the public key is correct.
- [ ] Read the `key_id` aloud; the ceremony witness writes it independently; compare.

## 6. Backup

- The secret key (or seed) is backed up **encrypted** to at least two media, stored in **two separate physical locations** controlled by the key holder's organization.
- The passphrase for the encrypted backup is held separately from the media (for example split between two people).
- A paper backup of the seed is acceptable only in a sealed, tamper-evident envelope in a safe.
- Never store a backup with the backup of another role key of the same epoch (for example two Witness keys).
- Test restoration once, on the offline machine, and record the result.

## 7. Fingerprint publication

Before a key is added to an epoch:

1. The key holder publishes the `key_id` through **at least two independent channels it controls** (for example its own website, a signed statement in its own repository, a printed publication, an institutional deposit).
2. The project publishes the proposed epoch configuration containing the public key.
3. Anyone can compare: `key_id` computed from the epoch configuration must equal the independently published values.
4. Any mismatch stops the transition.

## 8. Ceremony record

Keep a signed paper or offline record containing:

- Date, location, participants (names or roles, as the organization prefers to disclose).
- Role, network, intended epoch.
- Method, device model or tool name and version, and the checksum of the tool used.
- Public key and `key_id`.
- Backup media identifiers and storage locations (described, not published).
- Test signature result.
- Statement that the secret key was never exposed to a networked machine.

A redacted version (without storage locations) may be published.

## 9. Rotation

Rotate a key:

- When a holder leaves the role or the organization.
- When hardware is replaced or reaches end of support.
- When compromise is suspected (Section 10).
- Periodically, at a cadence each role defines (proposed: every 2 years for publisher and Witness keys).

Procedure: run a new ceremony; publish the new `key_id`; a governance transition replaces the old key with the new one (the new key signs acceptance where required); after the transition is certified, destroy the old secret key and its backups, and record the destruction.

## 10. Compromise response

1. **Stop using the key** immediately. A Witness stops signing; a publisher stops proposing.
2. **Notify** the other key holders of the epoch and the security contact ([SECURITY.md](../../SECURITY.md)) at once.
3. **Assess** what may have been signed with the key since the suspected compromise, using signing decision logs and the public archive.
4. **Remove** the key through an emergency governance transition ([GOVERNANCE.md](../../GOVERNANCE.md) Section 8).
5. **Replace** it with a new key from a new ceremony.
6. **Publish an incident report**: what happened, when, which objects might be affected, and what was done. Objects signed by the compromised key remain valid under their epoch's rules (the protocol cannot retroactively invalidate them); the report lets holders and interfaces label them.
7. **Review** how the compromise happened and update this guide if needed.

## 11. Test networks

Test-network keys follow the same structure but may use lighter procedures (for example generated on a developer machine) **only** if they are clearly marked as test keys, are never reused on production, and are never listed in a production epoch.
