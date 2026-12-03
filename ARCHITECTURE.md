# Architecture

**Status:** Describes HMP 2 as implemented on 2026-11-30. Protocol: [docs/specification/HMP-2.md](docs/specification/HMP-2.md). Requirements: [docs/specification/SPECIFICATION.md](docs/specification/SPECIFICATION.md).

## 1. Layers

```
  Clients                    website (apps/web) · humanity CLI · app (apps/mobile) · any third-party program
     │  create keys, sign, hold 24 h, publish; read and verify every event locally
     ▼
  Transport                  HTTP relays (/v2) · files and archives · local exchange (planned)
     │  untrusted: everything is verified on arrival
     ▼
  Holders                    Relays (accept under a published policy, serve)
                             Guardians (copy all or chosen segments, verify, keep, serve read-only)
     │  manifests describe copies; timestamp commitments are anchored with OpenTimestamps
     ▼
  Proof of time              Bitcoin, through OpenTimestamps (optional, external, replaceable by a future HIP)
```

There is no central component. The official deployment at humanmemoryprotocol.org is one relay plus one website, on Cloudflare for convenience.

## 2. Packages

| Package | Role | Platform |
| --- | --- | --- |
| `packages/protocol` | Canonical JSON, composite ML-DSA-65 + Ed25519 keys and strict Ed25519, hashing, Merkle sets, HMP 2 events, kinds, proof of work, segments, timestamps, interpretation, archive verification | Any JavaScript runtime, no platform APIs |
| `verifiers/python` | Independent implementation of the same rules; plain-text reader | Python 3.9+, standard library only |
| `packages/database` | SQL access for SQLite and Cloudflare D1, migrations | Node.js, Workers |
| `packages/core` | Event store, relay service and policy, Guardian sync, manifests, timestamp batching, archive export and import, OpenTimestamps client | Node.js, Workers |
| `packages/moderation` | Optional legal-only content check (Llama Guard on Workers AI, or another classifier) | Node.js, Workers |
| `packages/server` | The `/v2` HTTP interface (Hono) | Node.js, Workers |
| `tools/humanity-cli` | `humanity` command: memories, events, nodes, archives, keys | Node.js |
| `apps/web` | Website: write, hold, publish, read, retract, verify, keep | Browser |
| `apps/mobile` | Local-first app: private notes, write, hold, publish, read, opt-in Guardian | iOS and Android (Expo) |
| `apps/api` | Cloudflare Worker serving the website and a relay | Cloudflare |

## 3. Data

- **Events** are stored exactly as signed (JCS bytes) in `hmp2_events`, with derived columns for listing: kind, author, received order, `segment(id, 16)`, size, the timestamp commitment covering it, and whether this node withholds it (and why).
- **Tombstones** record identifiers whose content a node does not hold.
- **Timestamp commitments** hold the committed identifiers, the digest and, once obtained, the OpenTimestamps proof.
- **Manifest lists** keep the identifier set behind each manifest the node signed.
- **Archives** are directories of plain files ([HMP-2 Section 9.2](docs/specification/HMP-2.md)): readable and verifiable without any of this software.

The database is a cache of verified events and can be rebuilt from any archive or any peer.

## 4. Flows

**Writing.** The client builds the memory, shows every public field, creates a fresh key (or uses the author's key file), mines the proof of work in a background thread, signs, and holds the event on the device for 24 hours. Only the author's explicit action sends it to relays.

**Relaying.** A relay verifies the event, applies its published policy (difficulty, rate limit, clock skew, filter lists, optional content check), stores it and lists it in receive order with a cursor.

**Keeping.** A Guardian pages through each peer's list per segment, verifies every event, stores what is valid and in scope within its storage limit, remembers cursors, and signs manifests of its copy.

**Withholding.** A retraction by the author (or the author's successor key) or a filter list the node applies marks an event withheld: it is no longer listed or served, exports contain a tombstone instead of the content, and the event stays valid everywhere else.

**Recovering.** Collect any reachable copies, verify each event, take the union, compare with manifests.

## 5. Decisions

Architecture decision records from HMP 1 are kept in [docs/architecture/adr](docs/architecture/adr/README.md) as history. The decisions of HMP 2 are recorded in [HIP-0001](docs/hips/hip-0001-permissionless-memory-protocol.md) Section 6.
