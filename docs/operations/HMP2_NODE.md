# Running an HMP 2 Node

**Status:** Implemented and tested end to end over HTTP (`tools/humanity-cli/test/node2.test.ts`); not audited. A test relay runs at `https://humanmemoryprotocol.org/v2` on the test network `humanity-preview-3` (since 2026-11-30); no relay serves the public network `humanity` yet. Normative rules: [HMP-2.md](../specification/HMP-2.md). Decision: [HIP-0001](../hips/hip-0001-permissionless-memory-protocol.md).

One program, two modes, no permission needed:

| Mode | What it does | Accepts events | Typical home |
| --- | --- | --- | --- |
| `relay` | Accepts valid events under its own published policy, serves them, copies from other relays | Yes | A server with a DNS name |
| `guardian` | Copies all or chosen segments from relays and other Guardians, verifies everything, serves its copy read-only, signs manifests | No | A laptop, a home server, a NAS, an institution |

There is no genesis file, no account, no enrollment and no governance step. A node needs only the network name: `humanity` is the public network; any other name is a separate test network.

## 1. Get the tool

```
git clone https://github.com/arminkaimana/humanity.git && cd humanity
pnpm install --frozen-lockfile
pnpm --filter @humanity/cli build
alias humanity="node $PWD/tools/humanity-cli/dist/humanity.mjs"
```

Node.js 20 is used for the tests (the native SQLite module is built for it).

## 2. A Guardian

Whole archive:

```
humanity node init --dir ./hmp2-guardian --network humanity --mode guardian --peers https://relay.example.org
humanity node start --config ./hmp2-guardian/node.json
```

Part of the archive, for a small device. The archive is divided into `2^bits` segments by a hash of each event identifier (HMP-2 Section 6); choose the ones you keep and a storage limit:

```
humanity node init --dir ./hmp2-small --network humanity --mode guardian \
  --peers https://relay.example.org,https://mirror.example.net --segments 4:3,11 --quota-mb 100
```

What happens:

- Every event from every peer is verified (identifier, proof of work, signature, every field rule) before it is stored. A peer that serves something invalid is reported and cannot corrupt the copy.
- The node keeps what is in its scope, up to its limit, and serves it at `/v2/*` without accepting submissions.
- It signs a manifest of its copy once a day (`manifest_minutes`), so that others can compare copies and check completeness.
- `humanity node sync --config node.json` copies once; `humanity node status --config node.json` shows counts and scope.

## 3. A Relay

```
humanity node init --dir ./hmp2-relay --network humanity --mode relay --port 8870 --label "Example relay"
humanity node start --config ./hmp2-relay/node.json
```

Put it behind an HTTPS proxy (Caddy, nginx) on a DNS name. Its policy is in `node.json` and published at `/v2/info`:

| Setting | Default | Meaning |
| --- | --- | --- |
| `policy.min_difficulty` | `{"memory": 16}` | Proof of work required per kind; `default_min_difficulty` (8) for other kinds |
| `policy.daily_limit_per_client` | 200 | Events per client per day, counted with a daily keyed hash; no IP address is stored |
| `policy.max_future_seconds` | 600 | Refuse events claiming a creation time further in the future |
| `policy.filter_lists` | `[]` | Identifiers of filter list events this relay applies |
| `policy.text`, `policy.retention` | plain text | What you accept and keep, in your own words |
| `peers` | `[]` | Other relays to copy from |

Tell others where you are with a signed peer hint, sent to any relays:

```
humanity node announce --config node.json --endpoint https://relay.example.org --to https://other-relay.example.net
```

## 4. Writing and publishing a memory

```
humanity memory create --network humanity --out memory.json \
  --content "What I want the people of the future to know..." --language en --category life_lessons
```

- The command shows everything that will become public and the publication notice, then keeps the signed event **only in `memory.json`** for 24 hours (`--hold-hours`). Delete the file to withdraw it; it never left the device.
- Without `--key`, a new key is made for this memory and discarded: the memory cannot be linked to your other memories, and nobody can sign as its author again (so it cannot be retracted). With `--save-key FILE` the new key is kept; with `--key FILE` an existing key signs and memories become linkable.
- After the window: `humanity event publish --file memory.json --relay https://relay.example.org,https://other.example.net`. `--now` publishes earlier, deliberately.
- Retract later (with the same key): `humanity event retract --key author.key.json --network humanity --target ID --out retraction.json`, then publish it. Relays and Guardians that hold the retraction stop serving the memory; nobody can be forced.

## 5. Copies, verification and recovery

```
humanity node export --config node.json --out ./hmp2-archive     # writes and verifies an archive directory
humanity archive verify --dir ./hmp2-archive                      # TypeScript verifier
python3 -I verifiers/python/hmp2_verify.py archive ./hmp2-archive # independent Python verifier
humanity node import --config other/node.json --dir ./hmp2-archive
```

Events a node withholds (retracted, filtered, its own policy) are exported as tombstones, never as content. Copies merge by union; a recovery is complete with respect to a manifest when every identifier it lists is present as an event or a tombstone.

## 6. Timestamps

`humanity node timestamp --config node.json` commits to every event not yet covered (a Merkle root over sorted identifiers, HMP-2 Section 7.1). Submission to OpenTimestamps calendars happens only when you set `"timestamps": {"enabled": true}` in `node.json`; with `esplora_url` set, Bitcoin attestations are checked against block headers. Proofs are served at `/v2/timestamps/{id}`.

## 7. On Cloudflare

The Worker in `apps/api` serves the website and the same relay at `/v2` when `HMP2_NETWORK` is set (the preview deployment sets `humanity-preview-3`). It uses D1 migration `0007_hmp2`, applies the legal-only content check to memories unless `HMP2_CONTENT_CHECK = "off"`, accepts policy overrides in `HMP2_POLICY_JSON`, and batches timestamps in the scheduled handler when `ANCHORING_ENABLED = "true"`. The environment `humanity` in `wrangler.toml` is the prepared public network deployment; it is deployed only from a signed release ([LAUNCH.md](LAUNCH.md), [RELEASES.md](RELEASES.md)).

## 8. What is not done

- Only a test relay is running (`humanity-preview-3` at `https://humanmemoryprotocol.org/v2`, with the legal-only content check and the default policy). Events on a test network may be discarded when the test ends. HMP 1 is retired; `/v1` answers `410 Gone`.
- The Docker image is built from source (`infrastructure/docker/Dockerfile`) and not published to a registry.
- Proof of storage for partial Guardians is limited to manifests and spot checks by peers; segment rarity is not yet used to choose segments automatically.
- Not audited.
