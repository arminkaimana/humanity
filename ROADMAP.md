# Roadmap

Direction decided on 2026-11-30 ([HIP-0001](docs/hips/hip-0001-permissionless-memory-protocol.md)): a permissionless protocol, a small community, useful local-first applications, and a founder who becomes one participant among others.

| # | Step | State |
| --- | --- | --- |
| 1 | HIP-0001 and the HMP 2 specification | Done (draft) |
| 2 | Test vectors; TypeScript implementation; independent Python verifier | Done |
| 3 | Node with Relay and Guardian modes; timestamps; export and import | Done |
| 4 | First relay and the website on the test network `humanity-preview-3` | Done |
| 5 | Removal of HMP 1 from the code and documents (tag `hmp1-final`) | Done |
| 6 | Launch of the public network `humanity` | Waiting for operator decisions (below) |
| 7 | Local-first app for phones and computers with a built-in Guardian | In progress: first version in `apps/mobile` (iOS and Android, verified in the iOS Simulator against a local relay; not published to any store) |
| 8 | Independence Test ([INDEPENDENCE_TEST.md](INDEPENDENCE_TEST.md)) | Planned, after step 6 |

## Decisions needed before the public network (step 6)

These are irreversible or outward-facing and belong to the project operator:

1. **Start the public network.** Once memories are published on `humanity`, anyone can copy them indefinitely.
2. **Relay policy of the official deployment.** Required proof of work for memories (recommended 16 bits), daily limit per client, whether the legal-only content check stays on.
3. **Timestamping.** Whether the official relay submits commitments to OpenTimestamps calendars (`ANCHORING_ENABLED`), and with which Bitcoin header source.
4. **Independent relays and Guardians.** Who to invite to run them, so that the network does not depend on one deployment. Contacting people is for the operator, not for AI agents.
5. **Optional reviews.** An independent security review of the protocol and node; a counsel review of the official website and future store apps.
6. **Old keys.** Destroy the five HMP 1 preview keys (four Witness keys and one publisher key) kept by the operator, and record that they were destroyed.

## Step 7 in more detail

One app, useful with no other users: personal notes, saving from the system share menu, letters to the future kept on the person's devices, device-to-device transfer, export. A built-in Guardian is opt-in, with a storage limit the person chooses and Wi-Fi and charging conditions. Messaging comes later and only on an existing audited protocol. Private data never becomes HMP events.
