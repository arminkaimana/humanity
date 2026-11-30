# Deployment guide

This guide covers the two supported deployments. Both run the same code and produce byte-identical archives. Nothing here authorizes publishing real messages: a production network additionally needs the human tracks in [docs/human-tracks/STATUS.md](../human-tracks/STATUS.md).

## 0. Environments

| Environment | Network id | Purpose | Rules |
| ----------- | ---------- | ------- | ----- |
| development | `humanity-devnet*` | Local work | Any keys, synthetic content only |
| test | `humanity-test*` | Automated tests | Deterministic test keys (never reuse) |
| staging | `humanity-staging*` | Production rehearsal, Genesis Test | Real key ceremony, separate keys, synthetic or consented test content |
| production | chosen by governance | The real archive | Everything in Specification Section 32 |

Each environment has its own genesis manifest, keys, databases, buckets, queues and secrets. Development and staging content must never be published to production.

## 1. Key ceremony and genesis

1. Each role holder (publisher, every Witness, moderation operators, suppression signers, curators, context editors, partner approvers) generates their own key on their own machine, following [KEY_CEREMONY.md](../human-tracks/KEY_CEREMONY.md):
   ```bash
   humanity key generate --out publisher.key.json --label "publisher, epoch 1"
   humanity key show-public --key publisher.key.json
   ```
   Only the public key and key id leave the holder's machine.
2. Collect public keys into a genesis input file (example: `docs/operations/genesis-input.example.json`), including the moderation policy digest (`shasum -a 256 policies/1.0.txt`).
3. Create the manifest and publish its hash through several independent channels before use:
   ```bash
   humanity genesis create --input genesis-input.json --out genesis.json
   ```

## 2. Reference deployment (Node.js, no Cloudflare)

Requirements: Node.js 20+, a persistent disk, HTTPS termination (for example a reverse proxy).

1. Build the single-file CLI: `pnpm --filter @humanity/cli build` → `tools/humanity-cli/dist/humanity.mjs` (needs `better-sqlite3` installed next to it), or use the Docker image (`infrastructure/docker/Dockerfile`).
2. Write a publisher config (see the one produced by `humanity devnet create` for every field). Keep secrets in environment variables: `HUMANITY_ABUSE_SECRET` (≥ 32 random characters), `TURNSTILE_SECRET`, optional `ANTHROPIC_API_KEY`.
3. Place `policies/{version}.txt` next to `genesis.json`; the node checks its digest and archives it.
4. Start: `humanity serve --config publisher.json`.
5. Register reviewers and administrators: `humanity admin add-user --config publisher.json --key reviewer.pub.key.json --role reviewer`.
6. Witness operators each run `humanity witness start --config witness.json` on their own infrastructure.
7. Anyone can run a Guardian: `humanity guardian start --config guardian.json`.

## 3. Cloudflare deployment

Requirements: a Cloudflare account, Node.js 22+ (wrangler requirement), wrangler 4.

1. Create resources per environment: a D1 database, an R2 bucket, a Turnstile site.
2. Put the environment's `genesis.json` in `apps/api/genesis.json` and set `PINNED_GENESIS_HASH` in `wrangler.toml`.
3. Apply migrations: `wrangler d1 migrations apply humanity --remote` (migrations come from `packages/database/migrations`).
4. Set secrets: `wrangler secret put PUBLISHER_SECRET_KEY` and likewise `MODERATOR_SECRET_KEY`, `ABUSE_SECRET`, `TURNSTILE_SECRET`, optional `ANTHROPIC_API_KEY`.
5. Set `WITNESS_URLS` and `ALLOWED_ORIGINS`; build the web app (`pnpm --filter @humanity/web build`); deploy with `wrangler deploy`. `WITNESS_URLS` may stay empty: once a Witness key is authorized by a governance transition, the publisher uses the endpoint from that Witness's candidacy (Specification 49.3). Set `WITNESS_DISCOVERY = "off"` to use only `WITNESS_URLS`.
6. Publication runs every 10 minutes from the cron trigger inside the Durable Object.
7. Governance transitions are imported with a signed administrative request: `humanity admin request --network URL --key operator-admin.key.json --method POST --path /v1/admin/governance/transitions --body certificate.json` (see `docs/participants/ADMISSION.md`).

Keep at least one Cloudflare-independent replica (a Guardian) from the first day.

## 4. Budget safeguards

Configure in node settings (`settings.abuse`, `settings.publication`) and in provider dashboards:

- `globalDailySubmissions`, `perClientDailySubmissions`, `humanQueueCapacity`.
- Arweave daily and monthly spending limits (`ArweaveStore` options).
- Provider budget alerts at 50%, 75% and 90%.
- Emergency pause: `POST /v1/admin/publication/pause {"paused": true}` (signed, operator administrator). It stops new blocks and never touches history.

## 5. Anchoring

Disabled by default. Enabling it (`anchoring.enabled: true` or `ANCHORING_ENABLED=true`) submits one 32-byte digest per day to public OpenTimestamps calendars. Configure `esplora_url` or, preferably, verify proofs independently with the OpenTimestamps client and your own Bitcoin node.
