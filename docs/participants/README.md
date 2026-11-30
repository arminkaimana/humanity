# Join the Humanity Network

**Status:** Implemented and tested (protocol 1.3, Specification Section 49). No Witness or Guardian has been contacted or selected by the project. The preview network `humanity-preview-2` runs on keys created by one operator and needs independent Witnesses before anything is published.

The archive survives because many unrelated people and institutions hold and check it, not because of one website or one company. There are two roles you can take on. Both are open to anyone, and neither needs an account, an invitation code or a payment.

| | Guardian | Witness |
| --- | --- | --- |
| What you do | Keep a verified copy of the archive, optionally serve it as a mirror | Verify every proposed block, store it, and sign it; take part in governance |
| Permission needed | None | A governance transition approved by the current Witness quorum |
| Keys | None (or a key for optional receipts) | One Ed25519 Witness key, ideally made in a key ceremony |
| Effort | Install, sync, leave running; a laptop or a small server is enough | A reliable HTTPS server, monitoring, backups, timely responses, at least 30 days on the test network |
| Identity | Never required | Public description: organization type, country, hosting provider (a name is optional) |
| Can change history | No | No. Witnesses can refuse to sign; together they certify and govern. No one can rewrite a certified block |
| Guide | [GUARDIAN_GUIDE.md](GUARDIAN_GUIDE.md) | [WITNESS_GUIDE.md](WITNESS_GUIDE.md) |

Current Witnesses and the operator follow [ADMISSION.md](ADMISSION.md) to review candidates and admit them. People who want to invite an institution can use [INVITATION_TEMPLATE.md](INVITATION_TEMPLATE.md).

## The short version

Get the tool: Node.js 20+ and pnpm 10, then in the source release:

```
pnpm install
pnpm --filter @humanity/cli build
alias humanity="node $PWD/tools/humanity-cli/dist/humanity.mjs"
```

or build the Docker image: `docker build -f infrastructure/docker/Dockerfile -t humanity-node .`

Find the network's genesis hash in a source that does not depend on the network server: the repository's README, a printed record, a library deposit, another Guardian. For the preview network:

```
f6bd0a8fc1dd3a392fb5d7e9a809a6dd04fc5fe99e8ef713ca8dcb221c5f8296
```

**Guardian** (private, sends nothing anywhere):

```
humanity join guardian --network https://humanmemoryprotocol.org \
  --genesis-hash <hash> --dir ./humanity-guardian
cd humanity-guardian && humanity sync --config guardian.json
humanity guardian start --config guardian.json
```

**Witness candidate:**

```
humanity join witness --network https://humanmemoryprotocol.org \
  --genesis-hash <hash> --dir ./humanity-witness \
  --endpoint https://witness.example.org \
  --jurisdiction NL --provider "Example Hosting" \
  --organization-type library_or_archive --conflicts none --docker
```

Then follow the README the command writes into the directory.

## How trust works

- **The genesis hash is the root of trust.** Every `join` command refuses to continue if the network serves a genesis manifest with a different hash. Never take the hash from the server you are joining.
- **Enrollment proves only key possession.** Candidacies, announcements and receipts are signed with your own key (PROTOCOL.md Section 8.1). Anyone can check the signature with `humanity enrollment verify` or the Python verifier (`humanity_verify.py enrollment FILE`). A signature does not prove who you are or that you are independent; the review does that, in public.
- **Authority comes only from governance.** The operator cannot add a Witness. It can only relay a transition certificate that the current Witness quorum signed and that the new key accepted. Every node checks the certificate against the whole governance history.
- **Endpoints are untrusted transport.** After admission, the publisher sends proposals to the endpoint in your candidacy. If the endpoint were wrong or hostile, the worst outcome is a missing signature, never a forged one.
- **Receipts are compared, not believed.** A Guardian's availability receipt is checked against the node's own history and shown as consistent, inconsistent or not comparable.

## Privacy

- A private Guardian sends nothing to anyone. It downloads blocks from peers you choose and verifies them locally.
- An announced Guardian publishes a key, a kind, and optionally a label, a coarse region and a mirror address. Serving a public mirror reveals the server's network address to visitors.
- A Witness candidacy is public by design, because others must be able to judge independence. It names an organization type, a country and a hosting provider. The organization name, contact channel and fingerprint URLs are optional. Do not put personal data in it.
- Enrollment endpoints never store IP addresses. Rate limiting uses a daily-rotating keyed hash.

## API reference

```
GET  /v1/enrollment/invitation           Current epoch, counts and join commands
GET  /v1/enrollment/witness-candidacies  Public candidacies and whether each key is authorized
GET  /v1/enrollment/guardians            Announced Guardians and their latest receipt comparison
POST /v1/enrollment/records              Submit a signed candidacy, announcement or receipt
POST /v1/admin/governance/transitions    Import a quorum-signed transition (operator administrator)
```

Errors are JSON `{ "error": { "code", "message", "details" } }`. Enrollment codes: `invalid_enrollment_record` (422, with field issues), `record_in_future`, `record_too_old`, `https_required`, `key_role_conflict` (422), `stale_record`, `guardian_not_announced` (409), `rate_limited` (429).

## What is honest to say today

- Implemented and tested: the record formats with cross-language test vectors, the enrollment API on Cloudflare and Node.js, the `join`, `enrollment`, `witness check`, `guardian report`, `governance plan-witnesses` and `admin request` commands, automatic use of authorized Witnesses' endpoints by the publisher, the participation page `/join`, and an end-to-end test in which a new Witness joins a running network over HTTP, is admitted by the quorum and certifies a block.
- Not done: no candidate has been contacted; no independent Witness exists yet; the Docker image is not published to a registry (build it from source); the CLI and protocol have not been audited; the agreements in `docs/legal/` are unreviewed drafts.
