# Witness Guide

**Status:** Implemented and tested; not audited. Related: [README.md](README.md), [ADMISSION.md](ADMISSION.md), [../human-tracks/WITNESS_ONBOARDING.md](../human-tracks/WITNESS_ONBOARDING.md) (selection criteria), [../human-tracks/KEY_CEREMONY.md](../human-tracks/KEY_CEREMONY.md), [../legal/WITNESS_AGREEMENT.md](../legal/WITNESS_AGREEMENT.md) (draft, not reviewed by counsel), [../../GOVERNANCE.md](../../GOVERNANCE.md) Section 6, Specification Sections 9, 13 and 49.

This guide takes you from nothing to an admitted Witness. Each step says what to run, what you should see, and what can go wrong.

## 1. Before you apply

A Witness is an independent checkpoint authority. For every block the publisher proposes, your node recomputes every identifier, hash and Merkle root, checks every signature and attestation, stores the complete block, records its decision, and only then signs. It refuses any second block at the same height. Blocks become final only with the quorum's signatures, and governance changes (a new publisher, new Witnesses) need the quorum too.

The production configuration is 4 Witnesses with a quorum of 3. It is secure as long as at most one Witness is faulty. That is why independence matters more than anything else. Check yourself against [WITNESS_ONBOARDING.md](../human-tracks/WITNESS_ONBOARDING.md) Section 2:

- You are independent of the publisher, every other Witness, every moderation operator and the founder: no common control, ownership, management, employment, funding dependency or close family relationship.
- You can run a Linux server or container host reliably, with monitoring and backups.
- You can keep a key offline or in hardware, and you have a primary and a secondary person who can act within the agreed response time.
- You will refuse pressure from anyone, including the founder.

What you commit to: keep the node running and updated with signature-verified releases; never sign two blocks at one height; respond to proposals; report key compromise immediately; give notice before leaving (proposed: 60 days).

## 2. Requirements

| Item | Minimum | Notes |
| --- | --- | --- |
| CPU and memory | 1–2 cores, 1–2 GiB | Verification is hashing and signature checks |
| Disk | 10 GiB, growing with the archive | Durable, backed up |
| Network | A DNS name pointing to the server; ports 80 and 443 reachable | Caddy obtains the TLS certificate |
| OS | Maintained Linux with security updates; Docker optional | macOS works for testing |
| Clock | NTP-synchronized | `witness check` warns at more than 60 s difference |
| Key storage | Hardware key, HSM or an offline machine for the ceremony | The running node needs the key file; see Section 4 |
| Separation | Not in the same cloud account as the publisher or another Witness | Separate administrative credentials with phishing-resistant MFA |

## 3. Get the software

From the source release (verify the release signature or commit hash through a channel you trust):

```
git clone https://github.com/arminkaimana/humanity.git && cd humanity
pnpm install --frozen-lockfile
pnpm --filter @humanity/cli build
alias humanity="node $PWD/tools/humanity-cli/dist/humanity.mjs"
```

For Docker, build the image from the same tree: `docker build -f infrastructure/docker/Dockerfile -t humanity-node .`

## 4. The key

You have two options.

- **Recommended for production:** generate the key in a key ceremony on an offline machine ([KEY_CEREMONY.md](../human-tracks/KEY_CEREMONY.md)) with `humanity key generate --out witness.key.json`, record the ceremony, and pass the file to `join witness --key witness.key.json`. Keep test-network and production keys separate.
- **For the test network:** let `join witness` create the key. It writes `keys/witness.key.json` with mode 0600.

Rules: one key per network and role; never reuse the publisher's or another role's key (the network refuses a candidacy signed with a publisher key); never put the key in a repository, a backup of the node directory, chat, email or cloud storage.

## 5. Prepare the node in one command

First obtain the network's genesis hash from a source that does not depend on the network's server (the repository README, a printed record, another Witness). Then:

```
humanity join witness \
  --network https://humanmemoryprotocol.org \
  --genesis-hash <hash obtained independently> \
  --dir ./humanity-witness \
  --endpoint https://witness.example.org \
  --jurisdiction NL \
  --provider "Example Hosting" \
  --organization-type library_or_archive \
  --name "Example University Library" \
  --conflicts none \
  --docker
```

| Option | Meaning |
| --- | --- |
| `--network` | Any server of the network (official site, a mirror). Only used to download the genesis manifest and governance history, which are verified against your hash |
| `--genesis-hash` | Your independently obtained trust root. The command stops if the network serves anything else |
| `--endpoint` | The public HTTPS base URL of your Witness. The publisher will call `/v1/witness/status`, `/v1/witness/proposals` and `/v1/witness/certificates` under it |
| `--jurisdiction` | ISO 3166-1 alpha-2 country code of the legal home of the operator |
| `--provider` | Infrastructure provider (a cloud, a hosting company, or "On-premises") |
| `--organization-type` | `university`, `library_or_archive`, `nonprofit`, `technical_organization`, `company`, `public_institution`, `individual`, `other` |
| `--name` | Optional public name; omit to stay unnamed |
| `--contact` | Optional public contact channel (an address or a URL) |
| `--conflicts` | Required declaration of conflicts of interest; write `none` if there are none |
| `--fingerprint-urls` | Up to five comma-separated https URLs where you published your key id (can be added later) |
| `--key` | Use an existing key file from a ceremony |
| `--port` | Local port of the node (default 8811) |
| `--docker` | Listen on all interfaces inside the container and write a Compose file with the node and Caddy |
| `--submit` | Also submit the candidacy now (you can do it later) |

The directory then contains:

```
witness.json         node configuration (no secrets)
genesis.json         the verified genesis manifest
keys/witness.key.json  SECRET (absent if you used --key)
data/                decisions, stored blocks and governance history
candidacy.json       your signed candidacy (public, contains no secret)
Caddyfile            HTTPS reverse proxy for your endpoint
docker-compose.yml   node + Caddy
README.txt           the remaining steps with your values filled in
```

## 6. Start the node

With Docker:

```
cd humanity-witness && docker compose up -d
```

Without Docker: `humanity witness start --config witness.json` behind Caddy (`caddy run --config Caddyfile`) or your own HTTPS proxy forwarding to `127.0.0.1:8811`. Run the node under a service manager (systemd, launchd) with automatic restart.

## 7. Check it from outside

From a different machine or network:

```
humanity witness check --config witness.json --endpoint https://witness.example.org
```

Every check must pass: https endpoint, status answers, the node serves your key, pins the same genesis, reports a head, clock within 60 s. Typical failures: DNS not pointing to the server, ports 80/443 closed (Caddy cannot obtain a certificate), the proxy forwarding to the wrong port, the node not running.

## 8. Publish your fingerprint

Your key id is printed by `join witness` and in `README.txt`. Publish it in at least two places you control and the project does not: your organization's website, a signed statement in your own repository, a public mailing list post, a printed publication. Then add the URLs to the candidacy:

```
humanity enrollment resign --file candidacy.json --key keys/witness.key.json \
  --fingerprint-urls https://library.example.org/humanity-witness,https://git.example.net/library/witness-key
```

Reviewers compare these publications with the key in your candidacy. Any discrepancy stops onboarding.

## 9. Submit the candidacy

```
humanity enrollment submit --network https://humanmemoryprotocol.org --file candidacy.json
```

Expected answer: `"status": "published_for_review"`. The candidacy now appears at `/v1/enrollment/witness-candidacies` and on the website's participation page. You can check it offline first with `humanity enrollment verify --file candidacy.json` or `python3 -I verifiers/python/humanity_verify.py enrollment candidacy.json`.

To change the endpoint, contact or fingerprints later, re-sign and submit again (newer records replace older ones). To withdraw: `humanity enrollment resign --file candidacy.json --key ... --withdraw`, then submit. Withdrawing a candidacy does not remove an authorized key; only a transition does.

## 10. Review and test period

The current Witnesses review your candidacy in public against the onboarding criteria (independence, diversity, capability, integrity). They may ask questions through your contact channel. Expect at least 30 days of operation on the test network before production. Keep the node up during that time: availability is part of the review.

## 11. Admission

If the quorum decides to add you, you receive a proposed `transition.json` (Specification Section 13.3). Before accepting:

1. Check that the transition is for your network, starts from the current epoch, and adds exactly your public key: `humanity governance verify-transition` on the full history once it is assembled, and read `new_config` yourself.
2. Accept with your own key:

```
humanity governance accept-transition --key keys/witness.key.json --transition transition.json --out acceptance.json
```

3. Send `acceptance.json` back. When the certificate is assembled, import it into your node and restart it:

```
humanity governance import --config witness.json --certificate certificate.json
```

From then on the publisher sends proposals to your candidacy endpoint automatically. `humanity witness status --config witness.json` shows your head height and seals.

## 12. Operating

- **Monitoring:** alert on downtime of `/v1/witness/status`, on disk usage, and when your `head_height` falls behind the network head (`/v1/network/head` on any server of the network).
- **Backups:** back up `data/` (decisions, blocks, seals) encrypted to a second location. Never back up the key together with the data.
- **Upgrades:** only install releases whose signatures you verified. Stop, upgrade, start; decisions survive restarts.
- **Governance:** before signing any transition, verify it independently; `governance sign-transition` seals your current epoch permanently and asks for `--i-understand-this-seals-the-epoch`.
- **Equivocation:** your node refuses a second block at the same height and records evidence; report such evidence publicly.
- **Key compromise:** tell the other Witnesses immediately so the quorum can sign a key compromise notice and a transition replacing your key.

## 13. Leaving

Announce your intention (proposed notice: 60 days), keep signing until a transition removes your key, keep or hand over records as agreed, and destroy the key after the removal transition is certified, with a record of destruction.

## 14. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `The genesis manifest has hash …, not the pinned …` | You are talking to another network or your hash is wrong. Stop and re-check the hash through an independent channel |
| `invalid_enrollment_record` with field issues | Fix the named field (for example an `http://` endpoint, a lower-case country code) and run `join` again in a new directory or re-sign |
| `https_required` | Staging and production networks accept only https endpoints |
| `record_too_old` / `record_in_future` | Re-sign with `enrollment resign`; check the signing machine's clock |
| `stale_record` | A newer candidacy for this key is already recorded |
| `witness check`: status endpoint fails | DNS, firewall, proxy or node not running; see Section 7 |
| Proposals refused with `epoch_sealed` | Your node sealed the epoch for a transition; import the certificate and restart |
