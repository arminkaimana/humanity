# HUMANITY — Memory Beyond Time

**Leave something for those who have not yet been born.**

HUMANITY is an open protocol for messages to future generations, and the tools to use it. A memory is a small record that its author signs on their own device. Anyone may relay it, keep a copy, verify it or prove when it existed. No company, foundation, committee or founder owns the network or can erase it.

Created by a human. Preserved by humanity. Returned to every human.

## Status (2026-12-03)

| Part | State |
| --- | --- |
| Protocol HMP 2 ([specification](docs/specification/HMP-2.md), [HIP-0001](docs/hips/hip-0001-permissionless-memory-protocol.md)) | Draft, implemented twice (TypeScript and an independent Python verifier) with shared test vectors; not audited |
| Node with Relay and Guardian modes (`humanity node`) | Implemented, tested end to end over HTTP |
| Official deployment ([humanmemoryprotocol.org](https://humanmemoryprotocol.org)): the website and the relay of the network `humanity` | **Running since 2026-12-03**, release [v2.0.0](https://github.com/arminkaimana/humanity/releases/tag/v2.0.0) (signed, reproducible): write, hold, publish, read, retract, verify; carries sealed letters and chat messages with post-quantum signatures ([DEPLOYMENT.md](docs/operations/DEPLOYMENT.md)) |
| App for iOS and Android (`apps/mobile`) | Built: chats with bots, photos and files, several devices; notes in the person's cloud; sealed letters; public memories; a built-in Guardian. Not yet in the app stores |
| HMP 1 (publisher, Witness quorum, governance) | Retired on 2026-11-30; preserved at tag `hmp1-final` |

Nothing here has been independently audited. Nothing guarantees eternal storage.

## How it works

- **You sign on your device.** The website and the command-line tool create a key locally. No account, phone number or email address exists anywhere.
- **Your memory waits with you first.** A signed memory stays on your device for 24 hours. Delete it and it never existed anywhere else.
- **Anyone can keep it.** Relays pass memories on; Guardians keep verified copies of all or part of the archive. Every copy can be checked by anyone, offline.
- **Time is proven by Bitcoin.** The date an author writes is a claim. Proof that a memory existed by a certain time comes from OpenTimestamps, which anyone can obtain.
- **No one is in charge.** Each relay and Guardian decides what it keeps and serves. The protocol changes only through proposals (HIPs) that people choose to implement and run.

## Use it

Write a memory: open the website and choose *Write to the Future*. Or with the tool:

```
pnpm install --frozen-lockfile && pnpm --filter @humanity/cli build
alias humanity="node $PWD/tools/humanity-cli/dist/humanity.mjs"

humanity memory create --network humanity --out memory.json --content "..."
humanity event publish --file memory.json --relay https://humanmemoryprotocol.org   # after the 24-hour window
```

Keep a copy (a Guardian), whole or in part:

```
humanity node init --dir ./guardian --network humanity --mode guardian --peers https://humanmemoryprotocol.org
humanity node start --config ./guardian/node.json
```

Verify without trusting anyone:

```
humanity node export --config ./guardian/node.json --out ./archive
python3 -I verifiers/python/hmp2_verify.py archive ./archive
python3 -I verifiers/python/hmp2_verify.py read ./archive
```

Full guide: [docs/operations/HMP2_NODE.md](docs/operations/HMP2_NODE.md).

## Repository

| Path | Contents |
| --- | --- |
| `docs/specification/` | [SPECIFICATION.md](docs/specification/SPECIFICATION.md) (mission, principles, requirements), [HMP-2.md](docs/specification/HMP-2.md) (the protocol), changelog |
| `docs/hips/` | Humanity Improvement Proposals |
| `packages/protocol` | HMP 2 reference implementation (TypeScript) |
| `verifiers/python` | Independent verifier and plain-text reader, standard library only |
| `packages/core`, `packages/server`, `packages/database` | Node services: event store, relay, Guardian sync, timestamps, HTTP interface |
| `packages/moderation` | Optional legal-only content check used by the official relay |
| `tools/humanity-cli` | The `humanity` command |
| `apps/web` | The website (one client among many) |
| `apps/mobile` | The local-first app for phones (first version, not in any store) |
| `apps/api` | The website and relay on Cloudflare Workers (a convenience, not a dependency) |
| `tests/protocol-vectors/v2` | Test vectors both implementations reproduce |

Checks: `pnpm typecheck`, `pnpm test` (Node.js 20), `pnpm vectors`, `pnpm verify:python`.

## Principles

No cryptocurrency, token or NFT. No advertising, data sale, likes or followers. No owner of the network and no master key. No account required. Private data never enters the public archive. A count of keys or copies is never presented as truth, and a claimed date is never presented as proof. See [SPECIFICATION.md](docs/specification/SPECIFICATION.md) Section 3.

## License

Software and protocol: Apache License 2.0 ([LICENSE](LICENSE)). Documentation: CC BY 4.0.
