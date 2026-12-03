# Deploying humanmemoryprotocol.org

The official deployment of HUMANITY is one Cloudflare Worker, `humanity` (`apps/api/wrangler.toml`), on `humanmemoryprotocol.org` and `www.humanmemoryprotocol.org`. It serves:

- the website (`apps/web`, built for the network `humanity` by `apps/web/.env.release`);
- the HMP 2 relay of the network `humanity` at `/v2` ([HMP-2.md](../specification/HMP-2.md) Section 8), which carries public memories, sealed letters (Section 4.8) and chat messages (Sections 3.7, 4.9, 4.10);
- an hourly job that sends timestamp commitments to OpenTimestamps, checks proofs against Bitcoin headers and deletes expired messages.

Cloudflare is a convenient host, never a dependency: the same relay runs anywhere with `humanity node start` ([HMP2_NODE.md](HMP2_NODE.md)).

**Status:** Running since 2026-12-03, release v2.0.0 (commit 828ba96), D1 database `humanity`. The website files were checked against the signed release with `release:verify --live`.

Publishing on `humanity` is irreversible: once a memory or letter is accepted, anyone can copy and keep it. Every deployment is a signed, reproducible release ([RELEASES.md](RELEASES.md)) and is run by the operator.

## Configuration

| Setting | Value |
| --- | --- |
| Network | `humanity` |
| Proof of work | 16 bits for memories (HMP-2 recommended value), 8 bits for every other kind |
| Rate limit | 100 accepted events per client per day, counted with a daily keyed hash (no IP addresses stored) |
| Content check | The legal-only check of moderation policy 2.0 on memories (Workers AI, Llama Guard 3), failing closed. Letters and messages are encrypted and not checked |
| Timestamps | Public OpenTimestamps calendars every hour; Bitcoin headers from `https://blockstream.info/api` |
| Database | D1 database `humanity`, migrations in `packages/database/migrations` |
| Secrets | `ABUSE_SECRET` (32 random bytes, hex). Never committed |

## First deployment

Run from the repository root with Node.js 22. The `wrangler` commands run in `apps/api`.

1. **Database.**
   ```bash
   npx wrangler d1 create humanity
   ```
   Put the printed `database_id` into `[[d1_databases]]` in `apps/api/wrangler.toml`, replacing the placeholder, and commit it.

2. **Release keys.** Create the Ed25519 key on a hardware key and the post-quantum `ssh-mldsa44-ed25519` key offline, and add both to `RELEASE_SIGNERS` ([RELEASES.md](RELEASES.md), "The release keys"). Publish both fingerprints in two independent places.

3. **Publish the source.** Merge into `main`, so the released commit is public, and wait for CI, including the reproducibility check.

4. **Build and sign the release** on that `main` commit, from a clean checkout:
   ```bash
   pnpm install --frozen-lockfile
   pnpm release:build
   pnpm release:sign --key ~/.ssh/humanity_release --pq-key ~/.ssh/humanity_release_pq
   pnpm release:verify
   git tag -s v2.0.0 -m "HUMANITY 2.0.0" && git push origin v2.0.0
   gh release create v2.0.0 release/humanity-release.json release/humanity-release.json.sig release/humanity-release.json.pq.sig tools/humanity-cli/dist/humanity.mjs --title "HUMANITY 2.0.0" --notes "Signed, reproducible release. Verify: docs/operations/RELEASES.md"
   ```

5. **Database tables and the secret.**
   ```bash
   cd apps/api
   npx wrangler d1 migrations apply humanity --remote
   openssl rand -hex 32 | npx wrangler secret put ABUSE_SECRET
   ```

6. **Deploy.**
   ```bash
   npx wrangler deploy
   ```
   If another Worker in the account still holds the domains, wrangler asks whether to point them to `humanity`; answer yes.

7. **Check.**
   ```bash
   curl -s https://humanmemoryprotocol.org/v2/info
   pnpm release:verify --live https://humanmemoryprotocol.org
   ```
   `/v2/info` must show `"network":"humanity"`, `"memory":16`, and the kinds `letter`, `key_package` and `mls_message`.

## Later releases

Build, sign and verify the new commit as in step 4, apply new migrations (`npx wrangler d1 migrations apply humanity --remote`), then `npx wrangler deploy`. Migrations only add tables, columns and indexes, so they are applied before the Worker that needs them.

## If something goes wrong

The Worker can be fixed or rolled back (`npx wrangler rollback`), but events already accepted may already be copied by others. That is by design.
