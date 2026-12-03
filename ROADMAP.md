# Roadmap

Direction decided on 2026-11-30 ([HIP-0001](docs/hips/hip-0001-permissionless-memory-protocol.md)): a permissionless protocol, a small community, useful local-first applications, and a founder who becomes one participant among others.

| # | Step | State |
| --- | --- | --- |
| 1 | HIP-0001 and the HMP 2 specification | Done (draft) |
| 2 | Test vectors; TypeScript implementation; independent Python verifier | Done |
| 3 | Node with Relay and Guardian modes; timestamps; export and import | Done |
| 4 | First relay and the website on HMP 2 | Done |
| 5 | Removal of HMP 1 from the code and documents (tag `hmp1-final`) | Done |
| 6 | The official deployment of the network `humanity` on humanmemoryprotocol.org | Done 2026-12-03: the network `humanity` runs on humanmemoryprotocol.org from the signed, reproducible release v2.0.0, with composite post-quantum signatures ([DEPLOYMENT.md](docs/operations/DEPLOYMENT.md)) |
| 7 | App for phones and computers with a built-in Guardian | Redirected 2026-12-01 ([HIP-0002](docs/hips/hip-0002-sealed-letters-and-durable-personal-data.md)): notes move to the person's encrypted cloud, letters become sealed HMP events, and a messenger with developer bots is required. Built so far in `apps/mobile` (iOS and Android): notes in the person's cloud through the phone's own mechanisms (iCloud with keys in iCloud Keychain, which waits for the operator's iCloud container; the phone's Google backup with keys in Block Store on Android), a note turned into a letter, sealed letters in HMP (sealing, 24-hour hold, sending, retraction, opening by link and code on the date; checked in the iOS Simulator against a local relay), share-menu capture, public memories with the hold, verified reading, the opt-in Guardian with background sync, device-to-device transfer; checked in the iOS Simulator and an Android emulator. Not published to any store |
| 8 | Independence Test ([INDEPENDENCE_TEST.md](INDEPENDENCE_TEST.md)) | Planned, after step 6 |

## Step 6: decisions of 2026-11-30

The operator delegated these decisions to an AI agent on 2026-11-30 and chose to require signed, reproducible releases before the launch (SPECIFICATION Section 10).

1. **The public network.** On humanmemoryprotocol.org, from a signed release: [DEPLOYMENT.md](docs/operations/DEPLOYMENT.md). On 2026-12-02 the operator decided the project has no test network.
2. **Relay policy.** 16 bits of proof of work for memories, 8 for other kinds, 100 accepted events per client per day, legal-only content check on (moderation policy 2.0).
3. **Timestamping.** On: public OpenTimestamps calendars, Bitcoin headers from Blockstream's Esplora. Both receive hashes only and can be replaced.
4. **Independent relays and Guardians.** Invited openly by the documentation and the website's *Keep a copy* page. Inviting specific people or institutions is left to the operator: agents do not contact people.
5. **Reviews.** Not commissioned now; they need people and money. The software stays labeled "not audited" until an independent review is done.
6. **Old keys.** The five HMP 1 keys kept by the operator outside the repository are to be destroyed by the operator (the old Worker `humanity-preview` and its database were deleted on 2026-12-03) ([STATUS.md](docs/human-tracks/STATUS.md)), because it is a permanent deletion.

Done by the agent: release tooling ([RELEASES.md](docs/operations/RELEASES.md)) with a reproducibility check in CI, the production Worker `humanity`, the release build of the website. Left for the operator: the release key, the D1 database, merging and deploying (DEPLOYMENT.md).

## Step 7 in more detail

One app that people want to share, useful with no other users. HMP is the only protocol of the project.

1. **Notes in the person's cloud.** Through the phone's own mechanisms: iCloud on Apple devices, the phone's Google backup on Android, keys in iCloud Keychain or Block Store; a new phone recovers everything without signing in to anything in the app. Real iCloud needs the operator's Apple iCloud container.
2. **Sealed letters in HMP** (HIP-0002): a note can become a letter or part of one; letters open after a date, for key holders or whoever has the letter code; protocol vectors in two implementations first.
3. **Messenger with bots for developers:** MLS (RFC 9420) over HMP Relays in transient events that expire and are never archived, specified in [HIP-0003](docs/hips/hip-0003-messaging-over-hmp.md) (Draft). Done: the `key_package` and `mls_message` kinds with vectors in TypeScript and Python, and the holder rules in the node. Also done: `packages/messenger` (MLS with ts-mls over HMP), the Chats tab in the app with contact cards and a bot warning, and an example bot; checked in the iOS Simulator against a local relay. Leaving and removing members, with handover when the creator leaves, are done too. Interoperability with OpenMLS is tested in CI. Notifications (background checks, no push service) and single-use key packages are done. Photos and files and several devices per person are done too. Instant push needs the project's own server.
4. Share-menu capture, public memories, verified reading, opt-in Guardian, export: done.
