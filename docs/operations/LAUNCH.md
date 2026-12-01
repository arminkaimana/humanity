# Launching the public network `humanity`

**Status:** Decided on 2026-11-30 (ROADMAP.md step 6). Everything an agent can do is done. The steps below touch the operator's Cloudflare account, the release key and GitHub, so the operator runs them. Until step 7 succeeds, no relay serves `humanity`.

Starting the network is irreversible: once a memory is published on `humanity`, anyone can copy and keep it.

## What was decided

| Question | Decision |
| --- | --- |
| Where | `humanmemoryprotocol.org`, Worker `humanity` (environment `humanity` in `apps/api/wrangler.toml`), new D1 database `humanity`. The test network `humanity-preview-3` stays on the Worker `humanity-preview` at its workers.dev address. |
| Proof of work | 16 bits for memories (HMP-2 recommended value), 8 bits for every other kind |
| Rate limit | 100 accepted events per client per day, counted with a daily keyed hash (no IP addresses stored) |
| Content check | On: the legal-only check of moderation policy 2.0 (Workers AI), failing closed |
| Timestamps | On: commitments to the public OpenTimestamps calendars every hour; Bitcoin headers from `https://blockstream.info/api` |
| Releases | Deploy only a signed, reproducible release ([RELEASES.md](RELEASES.md)), version 2.0.0 |

## Steps

Run from the repository root with Node.js 22. `cd apps/api` is needed for the `wrangler` commands.

1. **Database.**
   ```bash
   npx wrangler d1 create humanity
   ```
   Put the printed `database_id` into `[[env.humanity.d1_databases]]` in `apps/api/wrangler.toml`, replacing the placeholder.

2. **Release key.** Create it on a hardware key and add it to `RELEASE_SIGNERS` ([RELEASES.md](RELEASES.md), "The release key"). Publish its fingerprint in two independent places.

3. **Publish the source.** Commit steps 1 and 2. Merge `claude/humanity-app` into `hmp2` and `hmp2` into `main` (pull request 1), so the released commit is public. Wait for CI, including the reproducibility check.

4. **Free the domain from the test Worker.** The test deployment no longer claims the custom domains:
   ```bash
   pnpm --filter @humanity/web run build:preview
   (cd apps/api && npx wrangler deploy)
   ```
   From here until step 7, humanmemoryprotocol.org does not answer.

5. **Build and sign the release** on the merged `main` commit, from a clean checkout:
   ```bash
   pnpm install --frozen-lockfile
   pnpm release:build
   pnpm release:sign --key ~/.ssh/humanity_release
   pnpm release:verify
   git tag -s v2.0.0 -m "HUMANITY 2.0.0" && git push origin v2.0.0
   gh release create v2.0.0 release/humanity-release.json release/humanity-release.json.sig tools/humanity-cli/dist/humanity.mjs --title "HUMANITY 2.0.0" --notes "Signed, reproducible release. Verify: docs/operations/RELEASES.md"
   ```

6. **Prepare the database and the secret** of the new Worker:
   ```bash
   cd apps/api
   npx wrangler d1 migrations apply humanity --remote --env humanity
   openssl rand -hex 32 | npx wrangler secret put ABUSE_SECRET --env humanity
   ```

7. **Start the network.** This is the irreversible step.
   ```bash
   npx wrangler deploy --env humanity
   ```

8. **Check.**
   ```bash
   curl -s https://humanmemoryprotocol.org/v2/info
   pnpm release:verify --live https://humanmemoryprotocol.org
   ```
   `/v2/info` must show `"network":"humanity"` and `"memory":16`. The website must not show the test network label.

9. **Remove what HMP 1 left behind.** The test Worker still holds three secrets no code reads:
   ```bash
   cd apps/api
   npx wrangler secret delete PUBLISHER_SECRET_KEY
   npx wrangler secret delete MODERATOR_SECRET_KEY
   npx wrangler secret delete TURNSTILE_SECRET
   ```
   Then destroy the five HMP 1 preview keys kept outside the repository (four Witness keys, one publisher key), and record the date in `docs/human-tracks/STATUS.md`.

10. **Record it.** Ask an agent to update SPECIFICATION Sections 4.1 and 4.2 (with a CHANGELOG entry), ROADMAP step 6, `docs/operations/HMP2_NODE.md`, `README.md` and `docs/human-tracks/STATUS.md` to say that `humanity` is running, and to point the default relay of the app at it.

## If something goes wrong

- Before step 7, nothing is irreversible. Redeploying `humanity-preview` with the old `routes` block gives the domain back to the test network.
- After step 7, the Worker can be fixed or rolled back (`npx wrangler rollback --env humanity`), but memories already accepted may already be copied by others. That is by design.
