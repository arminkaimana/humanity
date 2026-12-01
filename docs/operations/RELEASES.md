# Reproducible, signed releases

**Status:** Tooling implemented and checked: two builds of the same commit in different directories give the same bytes, signing and verification work with OpenSSH signatures, and a changed manifest is rejected. No release has been signed yet: the first release key must be created by the operator (below).

SPECIFICATION Section 10 requires releases to be signed and reproducible before the public network starts. A release is one commit of this repository built into:

| Artifact | Path | What it is |
| --- | --- | --- |
| `web` | `apps/web/dist` | The website, built for the public network `humanity` (`apps/web/.env.release`) |
| `worker` | `apps/api/dist` | The Cloudflare Worker bundle of the environment `humanity` (`apps/api/wrangler.toml`) |
| `cli` | `tools/humanity-cli/dist` | The `humanity` command in one file, also used by the Docker image |

`humanity-release.json` lists the SHA-256 and size of every file, the commit and the toolchain. It holds no time and no machine-specific path. `humanity-release.json.sig` is an OpenSSH signature (`ssh-keygen -Y sign`, namespace `humanity-release`) by a key listed in [RELEASE_SIGNERS](../../RELEASE_SIGNERS). Nothing here is new cryptography.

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
pnpm release:sign --key ~/.ssh/humanity_release
```

Signing refuses a dirty build and a `wrangler.toml` that still has the placeholder D1 database id.

## Verify (anyone)

```bash
pnpm release:verify --manifest humanity-release.json            # signature only
pnpm release:verify --manifest humanity-release.json --rebuild  # signature, then rebuild this checkout and compare
pnpm release:verify --manifest humanity-release.json --live https://humanmemoryprotocol.org  # what the site serves
```

Check out the commit named in the manifest before `--rebuild`. The Worker bundle cannot be fetched from Cloudflare, so `--live` compares the website files only; the Worker is covered by the rebuild.

CI rebuilds every pull request twice, in two directories, and fails if the manifests differ.

## The release key

Rules 3 to 8 of the key handling rules in [SECURITY.md](../../SECURITY.md) apply. In short:

1. Create the key on a hardware security key (preferred) or an offline machine, never in CI:
   ```bash
   ssh-keygen -t ed25519-sk -O resident -O application=ssh:humanity-release -C humanity-release -f ~/.ssh/humanity_release
   ```
2. Add its public key to `RELEASE_SIGNERS`:
   ```
   release@humanmemoryprotocol.org namespaces="humanity-release",valid-after="YYYYMMDD" sk-ssh-ed25519@openssh.com AAAA...
   ```
3. Publish the fingerprint (`ssh-keygen -lf ~/.ssh/humanity_release.pub`) through at least two independent channels before the first release, for example the repository and the website's *Keep a copy* page.
4. If the key is lost or compromised, publish a security advisory, remove it from `RELEASE_SIGNERS` and add a new one. Old releases stay verifiable by rebuilding.

The release key has no authority over the archive. It cannot sign, change or remove any memory.
