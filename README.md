# HUMANITY

**Memory Beyond Time.**

*Built by us. Belonging to humanity. Designed to outlive us.*

Humanity is an open-source, decentralized, independently recoverable archive of human memory. It lets people living today leave text messages for generations that have not yet been born: for humanity in 2100 or 3000, or for their own great-grandchildren.

It is a network built not for money, but for memory. There is no cryptocurrency, no NFT, no wallet requirement, no advertising, and no likes or followers.

## Status

**MVP software implemented; not yet launched.** No real message has been published and no production network exists.

Preview: **[humanmemoryprotocol.org](https://humanmemoryprotocol.org)** runs the preview network `humanity-preview-2`. Submissions are checked automatically but not published until independent Witnesses exist. Moderation is in an interim, automated legal-only mode with no human review (Specification Section 48): illegal content is refused, sensitive content is accepted only as a sealed family message, everything else is accepted.

- The Humanity Memory Protocol, two independent verifiers (TypeScript and Python), the publication pipeline, Witness and Guardian nodes, the HTTP API, the CLI, the Cloudflare and Cloudflare-independent deployments, and a local Genesis Test are implemented and tested.
- Launch depends on people: independent Witness operators, legal review, moderation operators and archival institutions. See [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) and [docs/human-tracks/STATUS.md](docs/human-tracks/STATUS.md).

## Join the network

Anyone can keep a verified copy of the archive as a **Guardian**, without permission. Independent operators can apply to become **Witnesses**, who verify and sign every block; they are admitted only by the existing Witnesses through a signed governance transition. One command prepares either node:

```
humanity join guardian --network https://humanmemoryprotocol.org --genesis-hash <hash> --dir ./humanity-guardian
humanity join witness  --network https://humanmemoryprotocol.org --genesis-hash <hash> --dir ./humanity-witness \
  --endpoint https://witness.example.org --jurisdiction NL --provider "Example Hosting" \
  --organization-type library_or_archive --conflicts none --docker
```

Preview network genesis hash: `f6bd0a8fc1dd3a392fb5d7e9a809a6dd04fc5fe99e8ef713ca8dcb221c5f8296`. Guides: [docs/participants/](docs/participants/README.md). Live list of candidacies and Guardians: [humanmemoryprotocol.org/join](https://humanmemoryprotocol.org/join).

## Why it is different

- **Designed to outlive its creators.** The project counts as successful when its founders are no longer necessary for it to exist.
- **The Genesis Test.** A mandatory, repeatable test: the original website, servers, cloud account, keys and founders are made unavailable, and an independent team must rebuild the complete archive and keep publishing. A local simulation runs with one command.
- **Verifiable, not just stored.** Every message has a deterministic identifier, is included in hash-linked blocks certified by independent Witnesses, and is timestamped through Bitcoin via OpenTimestamps.
- **Many independent copies.** Guardians (anyone can run one), IPFS, Arweave, and scheduled deposits with libraries and archival institutions.
- **Readable in a thousand years.** Plain UTF-8 text, documented JSON, an offline reader that opens from local files, and an Era Context Archive that explains our time.
- **Letters to your descendants.** A printable family key lets a family find its own messages generations later, without accounts or the original website. A message can also be sealed, so that only holders of the family key can read it.
- **Careful before it is permanent.** Governed, replaceable moderation; a withdrawal window for authors; suppression that never breaks verification of history.

## Quick start

Requirements: Node.js 20+, pnpm 10, Python 3.9+ (for the independent verifier).

```bash
pnpm install
pnpm test
```

Run the complete Genesis Test as a local simulation (creates a network, destroys the original publisher and its keys, recovers from independent copies, hands over to a successor through the Witness quorum, publishes again, and writes a report):

```bash
pnpm --filter @humanity/cli humanity genesis-test run --dir ./genesis-test-run
```

Run a local development network (four Witnesses, a publisher and a Guardian):

```bash
pnpm --filter @humanity/cli humanity devnet create --dir ./devnet
```

Then follow `devnet/README.txt`. Verify any archive or message certificate without network access:

```bash
python3 -I verifiers/python/humanity_verify.py archive ARCHIVE_DIR --genesis-hash HASH
```

## Repository map

| Path | What it is |
| ---- | ---------- |
| [docs/specification](docs/specification/SPECIFICATION.md) | Master specification (v1.2) |
| [PROTOCOL.md](PROTOCOL.md) | Humanity Memory Protocol v1: every format and verification rule |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the system fits together; ADRs in `docs/architecture/adr` |
| `packages/protocol` | Reference protocol implementation |
| `verifiers/python` | Independent verifier, Python standard library only |
| `packages/core`, `packages/server` | Services and HTTP API |
| `apps/api` | Cloudflare Workers deployment |
| `apps/web`, `apps/reader` | Web app and offline reader |
| `tools/humanity-cli` | `humanity` CLI and the Cloudflare-independent reference nodes |
| `tests/protocol-vectors` | Vectors every implementation must reproduce |
| [GOVERNANCE.md](GOVERNANCE.md), [GENESIS_TEST.md](GENESIS_TEST.md), [THREAT_MODEL.md](THREAT_MODEL.md) | Authority, independence test, threats |
| [PRIVACY.md](PRIVACY.md), [docs/legal](docs/legal/LEGAL_FRAMEWORK.md) | Drafts for legal review |

## Licensing

- Software and protocol: [Apache License 2.0](LICENSE).
- Documentation: CC BY 4.0.
- User messages: governed by separate publication terms, not by the software license.

Licensing choices are subject to legal review.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md) and the [specification](docs/specification/SPECIFICATION.md). Security issues: [SECURITY.md](SECURITY.md).
