# Reproducible, signed releases

**Status:** Tooling implemented and checked: two builds of the same commit in different directories give the same bytes, signing with two keys and verification work with OpenSSH signatures (`tools/release/test/release.test.ts`, with throwaway keys), and a changed manifest, a missing signature or a key not in `RELEASE_SIGNERS` is rejected. The two release keys were created on 2026-12-03 (fingerprints below and on the website's *Keep a copy* page).

SPECIFICATION Section 10 requires releases to be signed and reproducible before the public network starts. A release is one commit of this repository built into:

| Artifact | Path | What it is |
| --- | --- | --- |
| `web` | `apps/web/dist` | The website, built for the public network `humanity` (`apps/web/.env.release`) |
| `worker` | `apps/api/dist` | The Cloudflare Worker bundle of the official deployment (`apps/api/wrangler.toml`) |
| `cli` | `tools/humanity-cli/dist` | The `humanity` command in one file, also used by the Docker image |

`humanity-release.json` lists the SHA-256 and size of every file, the commit and the toolchain. It holds no time and no machine-specific path. A release carries two OpenSSH signatures (`ssh-keygen -Y sign`, namespace `humanity-release`) by the keys listed in [RELEASE_SIGNERS](../../RELEASE_SIGNERS), and both must verify ([HIP-0004](../hips/hip-0004-post-quantum-signatures-and-messaging.md) Section 4.5):

| File | Signer | Key |
| --- | --- | --- |
| `humanity-release.json.sig` | `release@humanmemoryprotocol.org` | Ed25519, on a hardware security key (`sk-ssh-ed25519`) or an offline machine |
| `humanity-release.json.pq.sig` | `release-pq@humanmemoryprotocol.org` | `ssh-mldsa44-ed25519`, a post-quantum hybrid of ML-DSA-44 and Ed25519 (OpenSSH 10.5 or later) |

The second signature keeps releases authenticated if elliptic curves fall; the first keeps a stolen software key from signing alone, because hardware tokens do not offer ML-DSA yet. Verifying needs OpenSSH 10.5 or later. Nothing here is new cryptography.

The signature only says who built a release. The proof is reproducibility: anyone can rebuild the commit and compare.

## Build

Toolchain: Node.js 22 and the pnpm version in `package.json` (`packageManager`). From a clean checkout of the release commit:

```bash
pnpm install --frozen-lockfile
pnpm release:build
```

The manifest is written to `release/humanity-release.json` (git-ignored). A build with uncommitted changes is marked `"dirty": true` and cannot be signed.

## Sign (operator)

```bash
pnpm release:sign --key ~/.ssh/humanity_release --pq-key ~/.ssh/humanity_release_pq
```

Signing refuses a dirty build, a `wrangler.toml` that still has the placeholder D1 database id, a missing key and a key of the wrong type. It writes `humanity-release.json.sig` and `humanity-release.json.pq.sig`.

## Verify (anyone)

```bash
pnpm release:verify --manifest humanity-release.json            # both signatures only
pnpm release:verify --manifest humanity-release.json --rebuild  # both signatures, then rebuild this checkout and compare
pnpm release:verify --manifest humanity-release.json --live https://humanmemoryprotocol.org  # what the site serves
```

Check out the commit named in the manifest before `--rebuild`. The Worker bundle cannot be fetched from Cloudflare, so `--live` compares the website files only; the Worker is covered by the rebuild.

CI rebuilds every pull request twice, in two directories, and fails if the manifests differ.

## The release keys

Rules 3 to 8 of the key handling rules in [SECURITY.md](../../SECURITY.md) apply. In short:

1. Create the Ed25519 key on a hardware security key (preferred) or an offline machine, never in CI:
   ```bash
   ssh-keygen -t ed25519-sk -O resident -O application=ssh:humanity-release -C humanity-release -f ~/.ssh/humanity_release
   ```
2. Create the post-quantum key with OpenSSH 10.5 or later, on an offline machine, protected by a passphrase, never in CI:
   ```bash
   ssh-keygen -t mldsa44-ed25519 -C humanity-release-pq -f ~/.ssh/humanity_release_pq
   ```
   Keep an encrypted offline copy. Hardware security keys do not offer ML-DSA yet; when they do, this key moves there.
3. Add both public keys to `RELEASE_SIGNERS`, each under its own identity:
   ```
   release@humanmemoryprotocol.org namespaces="humanity-release",valid-after="YYYYMMDD" sk-ssh-ed25519@openssh.com AAAA...
   release-pq@humanmemoryprotocol.org namespaces="humanity-release",valid-after="YYYYMMDD" ssh-mldsa44-ed25519@openssh.com AAAA...
   ```
   Verification refuses any other identity, a key type other than these, and a file without a key for each identity.
4. Publish both fingerprints (`ssh-keygen -lf FILE.pub`) through at least two independent channels before the first release, for example the repository and the website's *Keep a copy* page. The current keys:
   - `release@humanmemoryprotocol.org`, Ed25519: `SHA256:xgiWYcdP5kgn6Hv1wu0b64joBe5qn5q6wMWrzq93rjQ`
   - `release-pq@humanmemoryprotocol.org`, ML-DSA-44 + Ed25519: `SHA256:ueKxUtnLvWjkRsJ6nb4rndVH5RNPApPuiXZi5CGAgIs`

   Both were generated on the operator's computer without a hardware token (SECURITY.md, rule 3, exception of 2026-12-03) and are to be replaced by a hardware and an offline key.
5. If a key is lost or compromised, publish a security advisory, remove it from `RELEASE_SIGNERS` and add a new one. Old releases stay verifiable by rebuilding.

The release keys have no authority over the archive. It cannot sign, change or remove any memory.
