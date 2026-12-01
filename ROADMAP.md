# Roadmap

Direction decided on 2026-11-30 ([HIP-0001](docs/hips/hip-0001-permissionless-memory-protocol.md)): a permissionless protocol, a small community, useful local-first applications, and a founder who becomes one participant among others.

| # | Step | State |
| --- | --- | --- |
| 1 | HIP-0001 and the HMP 2 specification | Done (draft) |
| 2 | Test vectors; TypeScript implementation; independent Python verifier | Done |
| 3 | Node with Relay and Guardian modes; timestamps; export and import | Done |
| 4 | First relay and the website on the test network `humanity-preview-3` | Done |
| 5 | Removal of HMP 1 from the code and documents (tag `hmp1-final`) | Done |
| 6 | Launch of the public network `humanity` | Decided 2026-11-30; reproducible release tooling done; launch prepared and waiting for the operator to run [LAUNCH.md](docs/operations/LAUNCH.md) |
| 7 | Local-first app for phones and computers with a built-in Guardian | In progress: `apps/mobile` (iOS and Android) has notes, private letters, share-menu capture, public memories with the hold, verified reading, the opt-in Guardian with background sync, and encrypted device-to-device transfer, verified in the iOS Simulator against a local relay (background scheduling itself only runs on devices). Missing: Android verification, a physical-device test, desktop. Not published to any store |
| 8 | Independence Test ([INDEPENDENCE_TEST.md](INDEPENDENCE_TEST.md)) | Planned, after step 6 |

## Step 6: decisions of 2026-11-30

The operator delegated these decisions to an AI agent on 2026-11-30 and chose to require signed, reproducible releases before the launch (SPECIFICATION Section 10).

1. **Start the public network.** Yes, on humanmemoryprotocol.org, from a signed release. The test network `humanity-preview-3` stays available at the workers.dev address of the test Worker. Steps: [LAUNCH.md](docs/operations/LAUNCH.md).
2. **Relay policy.** 16 bits of proof of work for memories, 8 for other kinds, 100 accepted events per client per day, legal-only content check on (moderation policy 2.0).
3. **Timestamping.** On: public OpenTimestamps calendars, Bitcoin headers from Blockstream's Esplora. Both receive hashes only and can be replaced.
4. **Independent relays and Guardians.** Invited openly by the documentation and the website's *Keep a copy* page. Inviting specific people or institutions is left to the operator: agents do not contact people.
5. **Reviews.** Not commissioned now; they need people and money. The software stays labeled "not audited" until an independent review is done.
6. **Old keys.** The five HMP 1 preview keys are kept by the operator outside the repository, and three unused HMP 1 secrets are still stored in the test Worker. Removing them is LAUNCH.md step 9, for the operator, because it is a permanent deletion.

Done by the agent: release tooling ([RELEASES.md](docs/operations/RELEASES.md)) with a reproducibility check in CI, the Worker environment `humanity`, the release build of the website. Left for the operator: the release key, the D1 database, merging and deploying (LAUNCH.md).

## Step 7 in more detail

One app, useful with no other users: personal notes, saving from the system share menu, letters to the future kept on the person's devices, device-to-device transfer, export. A built-in Guardian is opt-in, with a storage limit the person chooses and Wi-Fi and charging conditions. Messaging comes later and only on an existing audited protocol. Private data never becomes HMP events.
