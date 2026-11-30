# Guardian Guide

**Status:** Implemented and tested; not audited. Related: [README.md](README.md), [../legal/GUARDIAN_AGREEMENT.md](../legal/GUARDIAN_AGREEMENT.md) (plain-language considerations; the optional agreement is an unreviewed draft), Specification Sections 12, 36.7 and 49.

A Guardian keeps a verified copy of the archive. Anyone may run one, without asking anyone. A Guardian holds no key that can change history: it downloads blocks from untrusted peers, checks every hash and signature back to the genesis hash you pinned, and stores only what verifies.

## 1. Choose a kind

| Kind | What it does | Typical setup |
| --- | --- | --- |
| `full` (default) | Keeps the complete archive and verifies it continuously; serves a local read API | A small always-on server, a home server, a NAS |
| `mirror` | Like `full`, and serves the archive publicly over HTTPS so others can sync from it | A server with a DNS name |
| `offline` | Syncs once a day (or whenever you run it) and serves nothing | A laptop, an archive workstation, an institution's ingest machine |

Every kind can be **private** (the default: nothing is sent to anyone) or **announced** (listed on the network and sending signed availability receipts).

Resources (targets, measured in [../operations/BENCHMARKS.md](../operations/BENCHMARKS.md) where available): 1 CPU core, 512 MiB–1 GiB RAM, 5 GiB disk to start, growing with the archive.

## 2. Get the software

```
git clone https://github.com/arminkaimana/humanity.git && cd humanity
pnpm install --frozen-lockfile
pnpm --filter @humanity/cli build
alias humanity="node $PWD/tools/humanity-cli/dist/humanity.mjs"
```

or `docker build -f infrastructure/docker/Dockerfile -t humanity-node .` (Linux, macOS, and Windows through Docker).

## 3. Get the genesis hash independently

The genesis hash is the only thing you must trust. Take it from a source that does not depend on the server you sync from: the repository's README, a printed record, a library deposit, another Guardian you know. The preview network's hash is `f6bd0a8fc1dd3a392fb5d7e9a809a6dd04fc5fe99e8ef713ca8dcb221c5f8296`.

## 4. Prepare in one command

Private full Guardian:

```
humanity join guardian --network https://humanmemoryprotocol.org \
  --genesis-hash <hash> --dir ./humanity-guardian
```

Public mirror, announced:

```
humanity join guardian --network https://humanmemoryprotocol.org \
  --genesis-hash <hash> --dir ./humanity-mirror \
  --kind mirror --endpoint https://mirror.example.net \
  --label "Example mirror" --region Europe --announce --docker
```

| Option | Meaning |
| --- | --- |
| `--network` | A server to download from. Announced mirrors whose receipts match the network's history are added as extra peers automatically |
| `--genesis-hash` | Your trust root; the command stops if the network serves another genesis |
| `--kind` | `full`, `mirror` or `offline` |
| `--endpoint` | Public HTTPS address of your mirror (mirror kind) |
| `--label`, `--region` | Optional public label and coarse region (never a precise location) |
| `--announce` | Create a Guardian key, publish a signed announcement, and send a signed receipt after every verified sync |
| `--port` | Local port of the read API (default 8850) |
| `--docker` | Listen on all interfaces inside the container; write a Compose file (with Caddy for a mirror) |

The directory contains `guardian.json` (configuration), `data/` (the archive and a local search index), `docker-compose.yml`, a `Caddyfile` for mirrors, `README.txt`, and, when announced, `keys/guardian.key.json` (secret, mode 0600) and `announcement.json`.

## 5. First sync

```
cd humanity-guardian
humanity sync --config guardian.json
```

The report shows `ok`, `head_height`, `head_hash`, blocks fetched and any blocks rejected from a peer that served something that did not verify. Rejections from one peer are normal and harmless: the Guardian tries the next peer.

## 6. Keep it running

```
humanity guardian start --config guardian.json      # or: docker compose up -d
```

It syncs every 60 minutes (offline kind: every 24 hours; change `sync_minutes`). Full and mirror kinds serve the same public read API as the official site (`/v1/network/*`, `/v1/blocks/*`, `/v1/messages/*`, `/v1/lineage/*`), so a mirror can stand in for the website.

An offline Guardian can instead run `humanity sync --config guardian.json` from a scheduled job and stay off the rest of the time.

## 7. Check your copy at any time

Without any network access:

```
humanity verify-archive --dir data/archive --genesis-hash <hash>
python3 -I verifiers/python/humanity_verify.py archive data/archive --genesis-hash <hash>
```

Two independent implementations should agree. To produce a self-describing package for long-term storage or an institution: `humanity export --dir data/archive --out ./humanity-export --tar humanity.tar`.

## 8. Peers and other sources

`guardian.json` lists `peers` (any Humanity read API: the official site, mirrors), `peer_manifest_files` (exported lists of mirrors, discovery hints only) and `local_sources` (archive copies on disks or exported packages). Add as many as you like; every object is verified, so a bad peer can waste time but cannot corrupt your copy. To build a peer list for others: `humanity peers export --network ID --urls URL,URL --out peers.json`.

## 9. Announcing (optional)

With `--announce`, the network lists your Guardian at `/v1/enrollment/guardians` and on the participation page. After each verified sync your Guardian signs an availability receipt (head height and hash, whether the copy is complete) and sends it to the networks in `report_to`. The network compares the receipt with its own history:

- **consistent:** it holds the same block at that height; you are counted as a Guardian with a consistent receipt;
- **inconsistent:** your copy names a different block (check your pinned genesis hash and peers; the receipt is kept as evidence);
- **not comparable:** you are ahead of that node.

Send a receipt now: `humanity guardian report --config guardian.json --network https://humanmemoryprotocol.org`.

Change the listing: edit with `humanity enrollment resign --file announcement.json --key keys/guardian.key.json --label "New label"`, then `humanity enrollment submit --network URL --file announcement.json`. Stop being listed: the same with `--withdraw`.

To announce a Guardian that was created private, run in its directory:

```
humanity guardian announce --config guardian.json --network https://humanmemoryprotocol.org [--kind mirror --endpoint https://mirror.example.net --label "…" --region "…"]
```

It creates the Guardian key if there is none, signs and submits the announcement, and adds the network to `report_to` so that receipts are sent after each sync.

## 10. What you hold, and your choices

You hold public messages written by other people. They passed the network's moderation, but moderation is not perfect. Read [../legal/GUARDIAN_AGREEMENT.md](../legal/GUARDIAN_AGREEMENT.md) Part A. In short:

- You choose what you hold and serve. You may apply suppression notices or your own policy. If you remove content, keep the redaction tombstone: your copy still verifies the whole history and counts as a verified redacted replica (receipts then say `complete: false`).
- Serving a public mirror exposes your server's address and may create obligations that an offline copy does not.
- You never have to tell the project who you are.

## 11. Backups and recovery

The archive is its own backup across Guardians: if your disk fails, a new `join guardian` with the same genesis hash rebuilds and re-verifies everything from any peer. Back up `keys/guardian.key.json` separately if you announced and want to keep the same identity.

## 12. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `No peer served the pinned genesis manifest` | Wrong hash, or no reachable peer. Re-check the hash; add peers or a local source |
| `No peer served a valid block at height N` | All peers are behind or serving invalid data at N. Add another peer; your copy up to N-1 stays valid |
| `guardian_not_announced` | Submit `announcement.json` before receipts |
| `stale_record` on a receipt | A receipt with the same or a later time was already recorded; wait for the next sync |
| Receipt shows inconsistent | Your copy or the node's differs at that height. Verify your archive offline and compare with another Guardian |
